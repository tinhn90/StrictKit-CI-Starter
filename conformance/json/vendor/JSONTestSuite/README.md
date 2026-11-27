# JSONTestSuite (vendored)

- Source: https://github.com/nst/JSONTestSuite
- Commit: `1ef36fa01286573e846ac449e8683f8833c5b26a` (2024-11-22)
- Copyright (c) 2016 Nicolas Seriot. MIT License; see `LICENSE`.
- Vendored: `test_parsing/` only, unmodified.

How `pnpm test:conformance` uses it:

- `y_*` must be accepted and `n_*` must be rejected (default strict
  options). Documented deviations are listed in `deviations.json`.
- `i_*` (implementation-defined) are compared against
  `i-snapshot.json`, a snapshot of current behavior. Regenerate it with
  `node packages/validator-json/scripts/run-conformance.mjs --update-snapshot`
  only when a behavior change is intended.
