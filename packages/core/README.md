# @strictly-validator-kit/core

Validator contract, registries, diagnostics, and resource limits for
StrictlyKit. No network or filesystem access. ESM only.

```ts
import {
  Registry,
  createValidator,
  type Validator,
} from "@strictly-validator-kit/core";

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
  `check(input, context)`. The engine applies option defaults, accepts
  `string` or any `ArrayBufferView` (passed to `check` as a `Uint8Array`
  over the same bytes; anything else throws `TypeError`), enforces
  `maxInputSize` before checking, handles `signal` and `timeoutMs`,
  measures duration and input size, and assembles the result.
- `tooManyIssues(maxIssues)`: the warning a `check` adds when it stops
  collecting at the issue cap. The engine also truncates as a backstop.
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
| `maxIssues`        | 100                        |

## Results

- `valid` is `true` only when there are no `error` issues. Warnings and
  `info` issues go to `warnings` and never affect validity.
  `includeWarnings: false` drops all of them (warning and info).
- At most `maxIssues` issues are kept; then one `core.too-many-issues`
  warning is added and further issues are not collected. Validation
  continues, so a cap of warnings does not make a valid input invalid.
  An error found after the cap still makes the result invalid and stays
  visible.
- `data` is present only when `valid` is `true`.
- `conformance` echoes the validator's declared implementation coverage.
  It says nothing about the current input. `coverage` is `null` unless
  measured.
- Core issue codes: `core.input-too-large`, `core.aborted`, and
  `core.timeout` are returned as errors, not thrown.
  `core.too-many-issues` is returned as a warning.

## Limitations

Checks are synchronous. Only an `AbortSignal` that is already aborted
when `validate` is called, and `timeoutMs` (enforced at the checkpoints
the validator calls), are honored. An abort requested by another task
during a check is not observed. To cancel validation of very large
inputs, run it in a Worker and terminate the Worker.
