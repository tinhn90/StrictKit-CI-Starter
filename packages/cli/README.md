# @strictlykit/cli

Command-line interface for StrictKit. This package exposes the `strictkit`
binary and, in this milestone, validates files as RFC 8259 JSON using
`@strictlykit/validator-json`. ESM only.

```sh
pnpm exec strictkit validate [--max-depth N] [--max-input-size SIZE] \
  [--strict|--no-strict] [--format text|github] "<globs...>"
```

Quote globs so the shell does not expand them before the CLI does
(for example `"conformance/json/fixtures/valid/*.json"`).

Exit 0 when every file is valid, 1 when any file is invalid, and 2 on
usage or IO errors. Warnings (for example `json.unsafe-integer`) do not
change the exit code. `--format github` prints Actions annotations
(`::error` / `::warning`); `line` and `col` are omitted when the issue
has no location.

See `StrictKit-Plan-and-Init.md` section 13 for the test-first contract
and PASS/FAIL examples.
