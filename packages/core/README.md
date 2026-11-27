# @strictkit/core

Validator contract, registries, diagnostics, and resource limits for
StrictKit. No network or filesystem access. ESM only.

```ts
import { Registry, createValidator, type Validator } from "@strictkit/core";

const validators = new Registry<Validator>("validator");
validators.register(myValidator); // explicit registration; duplicate ids throw
const result = await validators.require("json").validate(input);
```

## API

- Types from the plan (section 5): `Validator`, `ValidationInput`,
  `StandardReference`, `ValidationOptions`, `ValidationIssue`,
  `ValidationResult`, plus `ImplementationCoverage`.
- `Registry<T extends { id }>`: `register`, `get`, `require`, `has`,
  `list`. Use it for validators and for standard metadata.
- `createValidator(definition)`: builds a `Validator` from a synchronous
  `check(input, context)`. The engine applies option defaults, rejects
  non-`string`/`Uint8Array` input (`TypeError`), enforces
  `maxInputSize` before checking, handles `signal` and `timeoutMs`,
  measures duration and input size, and assembles the result.
- `resolveOptions(options)`: strict-by-default option resolution.
  Malformed option values throw (`TypeError` / `RangeError`).

## Defaults

| Option             | Default                    |
| ------------------ | -------------------------- |
| `strict`           | `true`                     |
| `maxInputSize`     | 10 MiB (bytes; UTF-8 size) |
| `maxDepth`         | 512                        |
| `timeoutMs`        | none                       |
| `includeWarnings`  | `true`                     |
| `includeLocations` | `true`                     |

## Results

- `valid` is `true` only when there are no `error` issues. Warnings and
  `info` issues go to `warnings` and never affect validity.
- `data` is present only when `valid` is `true`.
- `conformance` echoes the validator's declared implementation coverage.
  It says nothing about the current input. `coverage` is `null` unless
  measured.
- Core issue codes: `core.input-too-large`, `core.aborted`,
  `core.timeout`. These are returned as errors, not thrown.

## Limitations

Checks are synchronous. An `AbortSignal` is observed before the check
starts and at checkpoints the validator calls; `timeoutMs` is enforced
at those checkpoints.
