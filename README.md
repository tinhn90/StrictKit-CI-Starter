# StrictKit

Milestone 1 of the StrictKit monorepo (see `StrictKit-Plan-and-Init.md`):

- [`@strictkit/core`](packages/core): validator contract, registries,
  diagnostics, and resource limits.
- [`@strictkit/validator-json`](packages/validator-json): strict RFC 8259
  validator.
- [`@strictkit/cli`](packages/cli): `strictkit validate` CLI for those
  JSON files (exit 0/1/2, `--format text|github`).
- [`@strictkit/validator-uri`](packages/validator-uri): RFC 3986 URI and
  URI-reference validator with §5.2 reference resolution.
- [`@strictkit/validator-toml`](packages/validator-toml): TOML 1.0.0
  validator (smol-toml adapter).
- [`@strictkit/validator-yaml`](packages/validator-yaml): YAML 1.2.2
  validator, core schema (yaml adapter).
- [`@strictkit/validator-json-schema`](packages/validator-json-schema):
  JSON Schema Draft 2020-12 schema and instance validator.
- [`@strictkit/validator-xml`](packages/validator-xml): XML 1.0 Fifth
  Edition well-formedness validator (no external entities).
- `standards/registry`: versioned standard references.
- `conformance/json`, `conformance/uri`, `conformance/toml`, `conformance/yaml`, `conformance/json-schema`, `conformance/xml`: project-owned fixtures,
  manifests, and vendored suites.

```sh
pnpm install
pnpm build && pnpm test && pnpm test:conformance
pnpm exec strictkit validate --format github "conformance/json/fixtures/valid/*.json"
```

The sections below describe the CI setup this workspace was initialized
from.

## Required root files and scripts

The root `package.json` must be private, set `packageManager` to a
pinned pnpm version (for example `pnpm@10.0.0`), and define `build`,
`test`, `test:conformance`, `typecheck`, and `lint`. CI installs pnpm
from `packageManager` and installs dependencies with
`--frozen-lockfile`, so `pnpm-lock.yaml` must be committed.

The repository job also runs `pnpm exec prettier --check .`, so
Prettier must be available at the repository root (the plan's root
`package.json` includes a `format:check` script).

Each package must implement the scripts it participates in.

## Runtime compatibility

`scripts/runtime-smoke.mjs` imports the built public exports of
`@strictkit/core`, `@strictkit/validator-json`, `@strictkit/validator-uri`, `@strictkit/validator-toml`, `@strictkit/validator-yaml`, `@strictkit/validator-json-schema`, and `@strictkit/validator-xml` and asserts that each
module loads and exposes runtime exports. The Node, Bun, and Deno jobs
invoke that script with the corresponding runtime (`node`, `bun`, or
`deno run --node-modules-dir=manual`, which uses the pnpm-installed
`node_modules`). If the packages or exports are missing, the job fails. Do
not replace the script with a placeholder that exits successfully.

## Browser compatibility

The browser job does not run during bootstrap. To enable it:

1. Add `build:browser` and `test:browser` Turbo tasks.
2. Add a real browser runner such as Vitest Browser or Playwright.
3. Set the repository variable `STRICTKIT_BROWSER_CI` to `true`.

Do not treat browser compatibility as verified until that job is
enabled and passing.

## Repository validation

`scripts/validate-repository.mjs` expects the milestone 1 layout:
`packages/core`, `packages/validator-json`, `standards/registry`, and a
non-empty `conformance/json`. It also checks the required root scripts
and `pnpm-lock.yaml`. Additional directories under `packages/` without
a `package.json` are skipped with a warning. An existing `conformance/*`
directory must contain fixtures.

## Notes

- CI runs the repository job on Node 20 and Node 22, matching
  `engines.node` `>=20`.
- GitHub Actions in `ci.yml` are pinned to commit SHAs. When bumping,
  update the SHA and the tag comment together.
