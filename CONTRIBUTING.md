# Contributing to StrictlyKit

This file covers working on the repository itself. For what StrictlyKit
is and how to use it, see [README.md](README.md). The design and
milestone plan is in
[`StrictlyKit-Plan-and-Init.md`](StrictlyKit-Plan-and-Init.md).

## Repository layout

- `packages/*`: the published `@strictly-validator-kit/*` packages.
  `packages/validator` is published as `strictly-validator-kit` and
  re-exports all the others as one package.
- `standards/registry`: versioned standard references.
- `conformance/*`: project-owned fixtures, manifests, and vendored
  official or community test suites for each format.

## Set up

You need Node.js 20 or later and pnpm (the version pinned in
`packageManager`; `corepack enable` installs it).

```sh
pnpm install --frozen-lockfile
pnpm build
```

On Windows, if `corepack enable` fails with `EPERM` (it cannot write
to `C:\Program Files\nodejs` without admin rights), install the pnpm
shim in a folder you own instead. In Git Bash:

```sh
corepack enable pnpm --install-directory "$APPDATA/npm"
```

Then open a new terminal. Turbo needs `pnpm` on `PATH`, so
`corepack pnpm build` alone is not enough.

Run `pnpm build` before using the CLI, running the conformance tests,
or importing a package: each package is consumed from its `dist`
output.

## Develop

```sh
pnpm test              # unit tests
pnpm test:conformance  # fixtures and vendored suites (needs pnpm build)
pnpm typecheck
pnpm lint
pnpm format:check
```

## Release to npm

`.github/workflows/publish.yml` publishes every package under
`packages/` to npm: `strictly-validator-kit` (the all-in-one package)
and the `@strictly-validator-kit/*` packages.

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
   `tinhn90/strictly-validator-kit` and workflow `publish.yml`, then set
   Publishing access to require two-factor authentication and disallow
   tokens.

The same applies to any package added later (such as
`strictly-validator-kit`): publish its first version by hand
from its directory with `pnpm publish --access public --no-git-checks`,
then add its trusted publisher before the next tagged release.

Alternatively, save a granular npm token as the repository secret
`NPM_TOKEN` to let the workflow publish the first version, then delete
the secret once the trusted publishers are set up.

To release, push a tag with the new version. You do not need to edit
any `package.json` first:

```sh
git tag v1.2.3
git push origin v1.2.3
```

The workflow takes the version from the tag, writes it into every
`packages/*/package.json` for that run only (nothing is committed), and
resolves `workspace:*` dependencies to it. It fails if the tag is not a
valid version. It then runs typecheck, lint, build, unit and
conformance tests before publishing. The `version` field in the
repository therefore does not track the latest release; npm does.
Versions with a prerelease suffix (for example
`0.2.0-beta.1`) go to the `next` dist-tag; others go to `latest`.
When the repository is public, npm adds provenance to packages
published this way. Versions already on npm are skipped, so a failed run can be
re-run.
Run the workflow by hand from the Actions tab for a dry run that
publishes nothing.

## CI setup

### Required root files and scripts

The root `package.json` must be private, set `packageManager` to a
pinned pnpm version (for example `pnpm@10.0.0`), and define `build`,
`test`, `test:conformance`, `typecheck`, and `lint`. CI installs pnpm
from `packageManager` and installs dependencies with
`--frozen-lockfile`, so `pnpm-lock.yaml` must be committed.

The repository job also runs `pnpm exec prettier --check .`, so
Prettier must be available at the repository root (the plan's root
`package.json` includes a `format:check` script).

Each package must implement the scripts it participates in.

### Runtime compatibility

`scripts/runtime-smoke.mjs` imports the built public exports of
`@strictly-validator-kit/core`, `@strictly-validator-kit/validator-json`, `@strictly-validator-kit/validator-uri`, `@strictly-validator-kit/validator-toml`, `@strictly-validator-kit/validator-yaml`, `@strictly-validator-kit/validator-json-schema`, and `@strictly-validator-kit/validator-xml` and asserts that each
module loads and exposes runtime exports. The Node, Bun, and Deno jobs
invoke that script with the corresponding runtime (`node`, `bun`, or
`deno run --node-modules-dir=manual`, which uses the pnpm-installed
`node_modules`). If the packages or exports are missing, the job fails. Do
not replace the script with a placeholder that exits successfully.

### Browser compatibility

The browser job does not run during bootstrap. To enable it:

1. Add `build:browser` and `test:browser` Turbo tasks.
2. Add a real browser runner such as Vitest Browser or Playwright.
3. Set the repository variable `STRICTLYKIT_BROWSER_CI` to `true`.

Do not treat browser compatibility as verified until that job is
enabled and passing.

### Repository validation

`scripts/validate-repository.mjs` expects the milestone 1 layout:
`packages/core`, `packages/validator-json`, `standards/registry`, and a
non-empty `conformance/json`. It also checks the required root scripts
and `pnpm-lock.yaml`. Additional directories under `packages/` without
a `package.json` are skipped with a warning. An existing `conformance/*`
directory must contain fixtures.

### Notes

- CI runs the repository job on Node 20 and Node 22, matching
  `engines.node` `>=20`.
- GitHub Actions in `ci.yml` are pinned to commit SHAs. When bumping,
  update the SHA and the tag comment together.
