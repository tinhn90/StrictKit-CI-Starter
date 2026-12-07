# @strictly-validator-kit/validator

Every StrictlyKit validator in one package: JSON (RFC 8259), JSON Schema
(Draft 2020-12), TOML 1.0.0, YAML 1.2.2, XML 1.0 and URIs (RFC 3986),
plus the `@strictly-validator-kit/core` API. ESM only.

```sh
npm install @strictly-validator-kit/validator
```

```ts
import {
  createValidatorRegistry,
  jsonValidator,
  yamlValidator,
} from "@strictly-validator-kit/validator";

(await jsonValidator.validate('{"a": 1, "a": 2}')).errors[0]?.code; // "json.duplicate-key"
(await yamlValidator.validate("a: 1\n")).data; // [{ a: 1 }]

// Pick a validator by id: json, json-schema, toml, yaml, xml, uri, uri-reference.
const validators = createValidatorRegistry();
const result = await validators.require("toml").validate('title = "x"\n');
```

## Exports

- Everything exported by `@strictly-validator-kit/core` and the six
  validator packages, unchanged. The objects are the same ones those
  packages export.
- `builtInValidators`: every built-in validator, in a stable order.
- `createValidatorRegistry()`: a new `Registry<Validator>` holding every
  built-in validator, keyed by id. Each call returns a separate registry.
- Subpaths for one format at a time: `@strictly-validator-kit/validator/json`,
  `/json-schema`, `/toml`, `/yaml`, `/xml`, `/uri` and `/core`.

## Single package or separate packages

This package installs all the validators and their parser dependencies
(`smol-toml` and `yaml`). The package is marked side-effect free, so
bundlers drop the validators you do not import. If you only need one
format and want the smallest install, use that format's package
instead, for example `@strictly-validator-kit/validator-json`.

The CLI is a separate package: `@strictly-validator-kit/cli`.

See each validator package's README for its issue codes, coverage and
limitations.

## License

MIT.
