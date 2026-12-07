# StrictlyKit

Milestone 1 of the StrictlyKit monorepo (see `StrictlyKit-Plan-and-Init.md`):

- [`@strictly-validator-kit/core`](packages/core): validator contract, registries,
  diagnostics, and resource limits.
- [`@strictly-validator-kit/validator-json`](packages/validator-json): strict RFC 8259
  validator.
- [`@strictly-validator-kit/cli`](packages/cli): `strictlykit validate` CLI for those
  JSON files (exit 0/1/2, `--format text|github`).
- [`@strictly-validator-kit/validator-uri`](packages/validator-uri): RFC 3986 URI and
  URI-reference validator with §5.2 reference resolution.
- [`@strictly-validator-kit/validator-toml`](packages/validator-toml): TOML 1.0.0
  validator (smol-toml adapter).
- [`@strictly-validator-kit/validator-yaml`](packages/validator-yaml): YAML 1.2.2
  validator, core schema (yaml adapter).
- [`@strictly-validator-kit/validator-json-schema`](packages/validator-json-schema):
  JSON Schema Draft 2020-12 schema and instance validator.
- [`@strictly-validator-kit/validator-xml`](packages/validator-xml): XML 1.0 Fifth
  Edition well-formedness validator (no external entities).
- `standards/registry`: versioned standard references.
- `conformance/json`, `conformance/uri`, `conformance/toml`, `conformance/yaml`, `conformance/json-schema`, `conformance/xml`: project-owned fixtures,
  manifests, and vendored suites.

```sh
pnpm install
pnpm build && pnpm test && pnpm test:conformance
pnpm exec strictlykit validate --format github "conformance/json/fixtures/valid/*.json"
```

## How to use

The packages are not published to npm yet; use them from this
workspace. You need Node.js 20 or later and pnpm (the version pinned in
`packageManager`; `corepack enable` installs it).

### 1. Set up

```sh
git clone https://github.com/tinhn90/StrictKit-CI-Starter.git
cd StrictKit-CI-Starter
corepack enable
pnpm install --frozen-lockfile
pnpm build
```

Run `pnpm build` before using the CLI, running the conformance tests,
or importing a package: each package is consumed from its `dist`
output.

### 2. Validate JSON files with the CLI

```sh
pnpm exec strictlykit validate "config/**/*.json"
```

Quote the globs so the CLI expands them, not the shell. Each file prints
`PASS` or `FAIL` with its issues:

```text
FAIL  data/dup.json
  json.duplicate-key: Duplicate object member name (line 1, column 8)
```

| Option                     | Effect                                                                            |
| -------------------------- | --------------------------------------------------------------------------------- |
| `--strict` / `--no-strict` | Strict is the default. `--no-strict` turns interoperability errors into warnings. |
| `--max-depth N`            | Maximum nesting depth (default 512).                                              |
| `--max-input-size SIZE`    | Maximum file size in bytes (default 10 MiB).                                      |
| `--format text\|github`    | `github` prints GitHub Actions `::error` / `::warning` annotations.               |

Exit codes: `0` every file is valid, `1` at least one file is invalid,
`2` usage or IO error. Warnings never change the exit code.

The CLI only validates JSON in this milestone. For TOML, YAML, XML,
URIs, and JSON Schema, use the libraries below.

### 3. Run it in GitHub Actions

Add a step after install and build so invalid files show up as
annotations on the pull request:

```yaml
- run: pnpm exec strictlykit validate --format github "**/*.json"
```

The step fails when any file is invalid (exit 1).

### 4. Use the validators as libraries

Every validator has the same `validate(input, options?)` method. It
accepts a string or UTF-8 bytes and returns
`{ valid, errors, warnings, data }`; it does not throw on invalid input.

```ts
import { jsonValidator } from "@strictly-validator-kit/validator-json";
import { yamlValidator } from "@strictly-validator-kit/validator-yaml";

const result = await jsonValidator.validate('{"a": 1, "a": 2}');
result.valid; // false
result.errors[0]?.code; // "json.duplicate-key"

// Non-strict: the duplicate becomes a warning and the input is valid.
await jsonValidator.validate('{"a": 1, "a": 2}', { strict: false });

(await yamlValidator.validate("a: 1\n")).data; // [{ a: 1 }]
```

| Package                                         | Main export                                      | Validates                |
| ----------------------------------------------- | ------------------------------------------------ | ------------------------ |
| `@strictly-validator-kit/validator-json`        | `jsonValidator`                                  | RFC 8259 JSON            |
| `@strictly-validator-kit/validator-toml`        | `tomlValidator`                                  | TOML 1.0.0               |
| `@strictly-validator-kit/validator-yaml`        | `yamlValidator`                                  | YAML 1.2.2 (core schema) |
| `@strictly-validator-kit/validator-xml`         | `xmlValidator`                                   | XML 1.0 well-formedness  |
| `@strictly-validator-kit/validator-uri`         | `uriValidator`, `uriReferenceValidator`          | RFC 3986 URIs            |
| `@strictly-validator-kit/validator-json-schema` | `jsonSchemaValidator`, `createInstanceValidator` | JSON Schema 2020-12      |

Options shared by all validators (`strict`, `maxInputSize`, `maxDepth`,
`timeoutMs`, `maxIssues`, ...) and their defaults are listed in
[`packages/core`](packages/core/README.md#defaults). Each package README
lists its issue codes and limitations.

### 5. Develop

```sh
pnpm test              # unit tests
pnpm test:conformance  # fixtures and vendored suites (needs pnpm build)
pnpm typecheck
pnpm lint
pnpm format:check
```

### 6. Release to npm

`.github/workflows/publish.yml` publishes every package under
`packages/` to npm under the `@strictly-validator-kit` scope.

The workflow authenticates with npm
[Trusted Publishing](https://docs.npmjs.com/trusted-publishers) (OIDC),
so no npm token is stored in GitHub. npm only lets you add a trusted
publisher to a package that already exists, so the first release is
done once by hand.

One-time setup:

1. Create the `strictly-validator-kit` organization on npmjs.com.
2. Publish the first version of every package from your machine:

   ```sh
   pnpm install --frozen-lockfile && pnpm build
   npm login
   pnpm -r publish --access public --no-git-checks
   ```

3. For each package, open its Settings page on npmjs.com, add a trusted
   publisher for GitHub Actions with repository
   `tinhn90/StrictKit-CI-Starter` and workflow `publish.yml`, then set
   Publishing access to require two-factor authentication and disallow
   tokens.

Alternatively, save a granular npm token as the repository secret
`NPM_TOKEN` to let the workflow publish the first version, then delete
the secret once the trusted publishers are set up.

To release, set the same `version` in every `packages/*/package.json`,
commit, then push a matching tag:

```sh
git tag v0.1.0
git push origin v0.1.0
```

The workflow fails if the tag and the package versions differ. It then
runs typecheck, lint, build, unit and conformance tests before
publishing. Versions with a prerelease suffix (for example
`0.2.0-beta.1`) go to the `next` dist-tag; others go to `latest`.
When the repository is public, npm adds provenance to packages
published this way. Versions already on npm are skipped, so a failed run can be
re-run.
Run the workflow by hand from the Actions tab for a dry run that
publishes nothing.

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
`@strictly-validator-kit/core`, `@strictly-validator-kit/validator-json`, `@strictly-validator-kit/validator-uri`, `@strictly-validator-kit/validator-toml`, `@strictly-validator-kit/validator-yaml`, `@strictly-validator-kit/validator-json-schema`, and `@strictly-validator-kit/validator-xml` and asserts that each
module loads and exposes runtime exports. The Node, Bun, and Deno jobs
invoke that script with the corresponding runtime (`node`, `bun`, or
`deno run --node-modules-dir=manual`, which uses the pnpm-installed
`node_modules`). If the packages or exports are missing, the job fails. Do
not replace the script with a placeholder that exits successfully.

## Browser compatibility

The browser job does not run during bootstrap. To enable it:

1. Add `build:browser` and `test:browser` Turbo tasks.
2. Add a real browser runner such as Vitest Browser or Playwright.
3. Set the repository variable `STRICTLYKIT_BROWSER_CI` to `true`.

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
