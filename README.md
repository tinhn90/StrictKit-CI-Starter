# StrictlyKit

StrictlyKit checks that data files follow their specification exactly.
It validates JSON, TOML, YAML, XML, URIs and JSON Schema against the
published standard, reports every problem with a stable code and an
exact location, and never repairs or reinterprets the input.

Use it in CI to stop malformed or ambiguous configuration from being
merged, or as a library to validate untrusted input in an application.

## What it does

| Format      | Standard                                | Package                                         |
| ----------- | --------------------------------------- | ----------------------------------------------- |
| JSON        | RFC 8259                                | `@strictly-validator-kit/validator-json`        |
| TOML        | TOML 1.0.0                              | `@strictly-validator-kit/validator-toml`        |
| YAML        | YAML 1.2.2 (core schema)                | `@strictly-validator-kit/validator-yaml`        |
| XML         | XML 1.0 Fifth Edition (well-formedness) | `@strictly-validator-kit/validator-xml`         |
| URI         | RFC 3986                                | `@strictly-validator-kit/validator-uri`         |
| JSON Schema | Draft 2020-12                           | `@strictly-validator-kit/validator-json-schema` |

`@strictly-validator-kit/validator` bundles all of them in one package.
`@strictly-validator-kit/cli` provides the `strictlykit` command, which
validates JSON files today. `@strictly-validator-kit/core` holds the
shared validator contract that every package builds on.

## Why use it

Most parsers are lenient on purpose: they accept what they can and
quietly pick one meaning when the input is ambiguous. That is fine for
reading data, but not for checking it. StrictlyKit is built for
checking:

- **Catches what other parsers accept.** For example, `JSON.parse`
  takes `{"a": 1, "a": 2}` and silently keeps the last value. Two
  services reading the same file can then disagree on what it says.
  StrictlyKit reports `json.duplicate-key`. It also flags lone
  surrogates, a byte order mark, numbers that lose precision, TOML 1.1
  syntax in a TOML 1.0 file, and dates that do not exist.
- **Never changes your data.** Validation does not normalize, coerce or
  repair. The result says exactly whether the input conforms.
- **Precise, stable results.** Each issue has a machine-readable code
  (such as `json.duplicate-key`), a line and column, a JSON Pointer path
  where it applies, and the section of the standard it comes from.
- **Tested against the official suites.** Each validator runs the
  standard's official or community test suite in CI: JSONTestSuite,
  toml-test, yaml-test-suite, the W3C XML Conformance Test Suite and
  JSON-Schema-Test-Suite. Known deviations are listed, not hidden.
- **Safe on untrusted input.** Size, nesting depth, issue count and
  time limits are on by default. XML external entities are never
  loaded, entity expansion is capped, and risky JSON Schema patterns
  are screened.
- **Small and portable.** TypeScript and ESM. No network or file system
  access in the validators. Runs on Node.js 20 or later.

StrictlyKit tells you whether an input passes. Each package also
reports which parts of its standard it implements, so a passing input
is never taken as proof of full conformance.

## How to use it

### Check JSON files from the command line

```sh
npm install --save-dev @strictly-validator-kit/cli
npx strictlykit validate "config/**/*.json"
```

Quote the globs so the CLI expands them, not the shell. Each file is
reported as `PASS` or `FAIL`:

```text
FAIL  config/app.json
  json.duplicate-key: Duplicate object member name (line 1, column 10)
```

| Option                     | Effect                                                                            |
| -------------------------- | --------------------------------------------------------------------------------- |
| `--strict` / `--no-strict` | Strict is the default. `--no-strict` turns interoperability errors into warnings. |
| `--max-depth N`            | Maximum nesting depth (default 512).                                              |
| `--max-input-size SIZE`    | Maximum file size in bytes (default 10 MiB).                                      |
| `--format text\|github`    | `github` prints GitHub Actions `::error` / `::warning` annotations.               |

Exit codes: `0` every file is valid, `1` at least one file is invalid,
`2` usage or IO error. Warnings never change the exit code.

### Check files in GitHub Actions

With `--format github`, problems appear as annotations on the pull
request, and the step fails when a file is invalid:

```yaml
- run: npx strictlykit validate --format github "**/*.json"
```

### Validate data in your code

Install every validator in one package:

```sh
npm install @strictly-validator-kit/validator
```

```ts
import {
  createValidatorRegistry,
  jsonValidator,
  yamlValidator,
} from "@strictly-validator-kit/validator";

// Or pick a validator by id: json, json-schema, toml, yaml, xml, uri, uri-reference.
const validators = createValidatorRegistry();
await validators.require("toml").validate('title = "x"\n');
```

Or install only the format you need, for the smallest install:

```sh
npm install @strictly-validator-kit/validator-json
```

Every validator has the same `validate(input, options?)` method. It
accepts a string or UTF-8 bytes and returns `{ valid, errors, warnings }`,
plus the parsed value in `data` when the input is valid. It does not
throw on invalid input.

```ts
import { jsonValidator } from "@strictly-validator-kit/validator-json";

const result = await jsonValidator.validate('{"a": 1, "a": 2}');
result.valid; // false
result.errors[0]?.code; // "json.duplicate-key"
result.errors[0]?.location; // { line: 1, column: 10, offset: 9 }

// Non-strict mode keeps the finding as a warning; the input is valid.
await jsonValidator.validate('{"a": 1, "a": 2}', { strict: false });
```

The other formats work the same way:

```ts
import { yamlValidator } from "@strictly-validator-kit/validator-yaml";
import { tomlValidator } from "@strictly-validator-kit/validator-toml";
import { xmlValidator } from "@strictly-validator-kit/validator-xml";
import { uriValidator } from "@strictly-validator-kit/validator-uri";
import { createInstanceValidator } from "@strictly-validator-kit/validator-json-schema";

(await yamlValidator.validate("a: 1\n")).data; // [{ a: 1 }]
(await tomlValidator.validate('title = "x"\n')).valid; // true
(await xmlValidator.validate("<a></b>")).errors[0]?.code; // "xml.mismatched-tag"
(await uriValidator.validate("//example.com")).valid; // false: no scheme

const person = createInstanceValidator({
  type: "object",
  required: ["name"],
  properties: { name: { type: "string" } },
});
(await person.validate('{"name": 1}')).errors[0]?.code; // "json-schema.type"
```

Options shared by every validator, with their defaults:

| Option             | Default | Meaning                                         |
| ------------------ | ------- | ----------------------------------------------- |
| `strict`           | `true`  | Treat interoperability problems as errors       |
| `maxInputSize`     | 10 MiB  | Reject larger input with `core.input-too-large` |
| `maxDepth`         | 512     | Maximum nesting depth                           |
| `timeoutMs`        | none    | Stop with `core.timeout` after this time        |
| `maxIssues`        | 100     | Stop collecting issues after this many          |
| `includeWarnings`  | `true`  | Include warnings and info in the result         |
| `includeLocations` | `true`  | Include line, column and offset                 |

Each package README lists its issue codes, the parts of the standard it
covers, and its known limitations.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) to build, test or release the
project.

## License

MIT. See [LICENSE](LICENSE).
