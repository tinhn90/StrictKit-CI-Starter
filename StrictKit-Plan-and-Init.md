# StrictKit --- Project Plan & Initialization

**Document version:** 1.3\
**Status:** Milestone 1 is on `main`; `@strictkit/cli` is planned test-first (section 13)\
**Architecture:** TypeScript monorepo · pnpm · Turborepo\
**Targets:** Node.js, Browser, Deno, Bun\
**Validation philosophy:** Strict by default · standards-first ·
conformance-tested

------------------------------------------------------------------------

## 1. Project goal

StrictKit is a modular validation framework for checking technical data,
APIs, web formats, security artifacts, and infrastructure configuration
against explicitly identified specifications.

The project must distinguish:

-   **Input validity:** whether a particular input passes a validator.
-   **Implementation coverage:** which parts of a specification the
    validator implements and tests.
-   **Conformance evidence:** which official, community, and
    project-owned test suites have been executed.

A passing input must never be presented as proof that the implementation
fully conforms to an entire specification.

## 2. Locked architecture decisions

  -----------------------------------------------------------------------
  Area                                Decision
  ----------------------------------- -----------------------------------
  Language                            TypeScript

  Repository                          pnpm workspace monorepo

  Build orchestration                 Turborepo

  Build output                        ESM first; CJS only where a package
                                      needs it

  Runtimes                            Node.js, Browser, Deno, Bun

  Parser strategy                     Third-party parsers behind
                                      adapters, gated by conformance
                                      tests; a project-owned parser
                                      when no third-party parser can
                                      report what strict validation
                                      needs (see JSON note below)

  Package strategy                    Independently installable
                                      packages + aggregate package

  Validation behavior                 Strict by default; no implicit
                                      repair or normalization

  Tests                               Unit, conformance, differential,
                                      security, runtime compatibility

  Release                             Changesets + npm

  Documentation                       Markdown initially;
                                      VitePress/TypeDoc as the docs site
                                      matures
  -----------------------------------------------------------------------

**Parser exception (JSON, decided in milestone 1):** the JSON validator
uses a small project-owned parser instead of `JSON.parse` or a
third-party parser. `JSON.parse` cannot detect duplicate member names
or unpaired surrogate escapes, and reports no positions, so it cannot
produce the strict diagnostics this plan requires. The parser is gated
by project-owned fixtures and the vendored JSONTestSuite
(`conformance/json/vendor`).

**Runtime support policy:** advertise a runtime only after its CI job
passes for the specific package. Do not assume every validator is
browser-compatible merely because Core is browser-compatible. CI
tests Node.js 20 and 22, matching `engines.node` `>=20`.

## 3. MVP scope

### Core

-   Validator registry and lookup
-   Standard metadata registry
-   Unified validation result and diagnostics
-   Input-size and depth limits
-   AbortSignal support (see cancellation note in section 5)
-   Explicit validator registration
-   No network access or filesystem access in Core

### Initial validators

1.  JSON --- RFC 8259
2.  JSON Schema --- Draft 2020-12
3.  YAML --- YAML 1.2.2
4.  XML --- XML 1.0 (secure parser configuration required)
5.  TOML --- TOML 1.0
6.  URI --- RFC 3986

### Follow-up domains

-   Web: WHATWG URL, HTTP semantics and headers, MIME, HTML
-   API: OpenAPI, GraphQL, AsyncAPI, JSON-RPC
-   Network: IPv4, IPv6, CIDR, DNS
-   Security: Base64, JWT/JWS/JWE/JWK, PEM, X.509
-   Database: SQL standard profiles and dialects
-   DevOps: Docker Compose, Kubernetes, OCI, Terraform, Helm

Do not promise full standards coverage in the MVP. Each validator must
publish supported sections, unsupported sections, known limitations, and
test evidence.

## 4. Suggested repository layout

``` text
strictkit/
├── packages/
│   ├── core/
│   ├── validator-json/
│   ├── cli/                       # JSON validation CLI (section 13)
│   ├── validator-json-schema/
│   ├── validator-yaml/
│   ├── validator-xml/
│   ├── validator-toml/
│   ├── validator-uri/
│   └── validator/                 # aggregate package
├── standards/
│   └── registry/
├── conformance/
│   ├── json/
│   ├── json-schema/
│   ├── yaml/
│   ├── xml/
│   ├── toml/
│   └── uri/
├── docs/
├── examples/
├── scripts/
├── package.json
├── pnpm-workspace.yaml
├── turbo.json
├── tsconfig.base.json
└── README.md
```

Initialization (section 9) creates only `packages/core`,
`packages/validator-json`, `standards/registry`, and
`conformance/json`. Additional validator packages and conformance
suites are added in later phases.

## 5. Public API contract

### Validator

``` ts
export interface Validator<T = unknown> {
  readonly id: string;
  readonly name: string;
  readonly standard: StandardReference;

  validate(
    input: ValidationInput,
    options?: ValidationOptions
  ): Promise<ValidationResult<T>>;
}

// Any ArrayBufferView is accepted and read as raw bytes.
export type ValidationInput = string | Uint8Array | ArrayBufferView;
```

### Standard reference

``` ts
export interface StandardReference {
  id: string;
  organization:
    | "IETF"
    | "W3C"
    | "WHATWG"
    | "ECMA"
    | "ISO"
    | "OTHER";
  name: string;
  version: string;
  specificationUrl: string;
  status: "current" | "superseded" | "deprecated" | "draft";
}
```

### Options and results

``` ts
export interface ValidationOptions {
  strict?: boolean;                 // defaults to true
  maxInputSize?: number;
  maxDepth?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  includeWarnings?: boolean;
  includeLocations?: boolean;
  maxIssues?: number;               // defaults to 100
}

export interface ValidationIssue {
  code: string;
  severity: "error" | "warning" | "info";
  message: string;
  path?: string;
  location?: {
    line?: number;
    column?: number;
    offset?: number;
  };
  standardReference?: {
    id: string;
    section: string;
  };
}

export interface ValidationResult<T = unknown> {
  valid: boolean;
  validator: string;
  standard: StandardReference;
  conformance: {
    level: "full" | "partial";
    coverage: number | null;
  };
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  data?: T;
  metadata: {
    durationMs: number;
    inputSize: number;
  };
}
```

**Cancellation (milestone 1):** validators run synchronously. Only an
`AbortSignal` that is already aborted when `validate` is called, and
`timeoutMs` (checked cooperatively during parsing), are honored. An
abort requested by another task while a synchronous parse runs is not
observed. To cancel validation of very large inputs, run it in a
Worker and terminate the Worker.

**Issue cap:** at most `maxIssues` issues are collected; then one
`core.too-many-issues` warning is added, further issues are not
collected, and validation continues. `result.valid` is true if and only
if the input has no error-severity issues, including errors found after
the cap. The cap itself does not make a valid input invalid.

`conformance.level` describes the implementation's declared coverage; it
does not describe whether the current input is valid. Coverage
percentages must not be invented or inferred from a small fixture set.

## 6. Delivery plan

  -----------------------------------------------------------------------
  Phase                   Work                    Exit criteria
  ----------------------- ----------------------- -----------------------
  0\. Bootstrap           Workspace, TypeScript,  Clean install and build
                          lint, test, CI          

  1\. Core                Interfaces, registry,   Mock validator passes
                          engine, diagnostics,    tests
                          limits                  

  2\. JSON                RFC 8259 parser         Valid/invalid fixture
                          (project-owned, see     suite and
                          section 2) and fixtures JSONTestSuite pass

  3\. Schema              JSON Schema 2020-12     Draft-specific test
                                                  suite passes

  4\. Data formats        YAML, XML, TOML         Parser adapters and
                                                  documented limitations

  5\. URI                 RFC 3986 profile        URI conformance tests
                                                  pass

  6\. Distribution        Aggregate package,      Install/import/CLI
                          exports, CLI            smoke tests pass

  7\. Release candidate   Runtime matrix,         Release gates pass
                          security, docs,         
                          benchmarks              
  -----------------------------------------------------------------------

Phase 6's CLI is brought forward for the JSON validator that already
exists (see section 13). It does not add other format validators.

Indicative schedule for a small focused team: 8--10 weeks. Actual timing
depends on specification coverage, parser selection, and test-suite
work.

The CI skeleton lands in Phase 0, including lint and format checks.
Runtime jobs become required once public package exports exist. The
browser job is enabled only after a real browser runner is in place.
The release gates in section 11 apply at Phase 7.

## 7. Definition of done for every validator

-   Identifies the exact specification and version.
-   Documents supported and unsupported sections.
-   Uses a parser adapter where appropriate, or documents why a
    project-owned parser is needed (as for JSON in section 2).
-   Has valid, invalid, edge-case, and adversarial fixtures.
-   Maps diagnostics to stable error codes.
-   Includes specification section references where evidence supports
    them.
-   Has resource limits and safe defaults.
-   Has runtime compatibility tests for every advertised runtime.
-   Has license and dependency review.
-   Does not silently normalize or repair input.

## 8. Security requirements

-   Enforce input-size and nesting limits.
-   Support cancellation.
-   Avoid unbounded parsing and catastrophic regular expressions.
-   Disable XML external entity resolution and uncontrolled external DTD
    loading.
-   Do not fetch remote references by default.
-   Do not perform DNS lookups implicitly.
-   Never fetch JWT-provided `jku` or `x5u` URLs automatically.
-   Do not execute Docker, Kubernetes, Terraform, or other configuration
    files.
-   Do not log raw secrets or tokens.
-   Use established cryptographic libraries; do not implement
    cryptographic primitives.

## 9. Initialization

The following commands create the initial workspace and package
skeleton. Run them in a terminal with Node.js and Corepack available.

### 9.1 Create workspace

``` bash
mkdir strictkit
cd strictkit

corepack enable
corepack prepare pnpm@10.0.0 --activate

pnpm init
mkdir -p packages/core packages/validator-json
mkdir -p standards/registry
mkdir -p conformance/json
mkdir -p docs examples scripts
```

### 9.2 Root package.json

Replace the generated root `package.json` with:

``` json
{
  "name": "strictkit-monorepo",
  "private": true,
  "version": "0.1.0",
  "packageManager": "pnpm@10.0.0",
  "engines": {
    "node": ">=20"
  },
  "scripts": {
    "build": "turbo run build",
    "test": "turbo run test",
    "test:conformance": "turbo run test:conformance",
    "typecheck": "turbo run typecheck",
    "lint": "turbo run lint",
    "format": "prettier --write .",
    "format:check": "prettier --check .",
    "clean": "turbo run clean"
  },
  "devDependencies": {
    "turbo": "^2.0.0",
    "typescript": "^5.0.0",
    "vitest": "^3.0.0",
    "tsx": "^4.0.0",
    "eslint": "^9.0.0",
    "prettier": "^3.0.0",
    "fast-check": "^3.0.0",
    "tinybench": "^4.0.0"
  }
}
```

Pin exact tool versions through the lockfile after dependency
resolution. The version ranges above are bootstrap examples, not a claim
that they are the latest releases. Use one pinned pnpm version in
`packageManager`; CI reads that field and does not pass a separate
pnpm version. Keep `engines.node` at `>=20` so it matches the CI
matrix (Node 20 and 22).

### 9.3 pnpm-workspace.yaml

``` yaml
packages:
  - "packages/*"
```

### 9.4 turbo.json

``` json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "outputs": ["dist/**"]
    },
    "test": {
      "dependsOn": ["build"],
      "outputs": []
    },
    "test:conformance": {
      "dependsOn": ["build"],
      "outputs": []
    },
    "typecheck": {
      "dependsOn": ["^typecheck"],
      "outputs": []
    },
    "lint": {
      "outputs": []
    },
    "clean": {
      "cache": false
    }
  }
}
```

### 9.5 tsconfig.base.json

``` json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "skipLibCheck": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "forceConsistentCasingInFileNames": true
  }
}
```

### 9.6 Install dependencies

``` bash
pnpm install
```

Commit `pnpm-lock.yaml`. CI installs with `--frozen-lockfile`.

### 9.7 Git ignore and license

Add a `.gitignore` that excludes `node_modules`, `dist`, `.turbo`,
`coverage`, and `.env*` files. Add a `LICENSE` before publishing.

### 9.8 Tooling configuration

Add ESLint, Prettier, and Vitest configuration at the repository
root, and in packages as needed. CI runs `pnpm lint` and
`pnpm exec prettier --check .`.

`test:conformance` is a Turbo task defined in `turbo.json`. Each
package that participates implements a `test:conformance` script;
packages without one are skipped by Turbo. The JSON package should
run the fixtures under `conformance/json`. CI calls
`pnpm test:conformance` after the unit tests. A conformance
directory that exists must contain fixtures; an empty directory
fails repository validation.

### 9.9 Changesets

Initialize Changesets when you are ready to prepare a publishable
release, and no later than Phase 7. A package cannot be published
without changesets and release notes (section 11).

### 9.10 CI

Copy `.github/workflows/ci.yml` and `scripts/` from the StrictKit CI
starter into the repository.

The repository job runs on Node 20 and Node 22. It validates the
workspace, then runs install, typecheck, lint, format check, build,
unit tests, and conformance tests. Milestone 1 validation requires
`packages/core` and `packages/validator-json`. Additional directories
under `packages/` without a `package.json` are skipped with a
warning.

Runtime jobs import the built public exports of `@strictkit/core` and
`@strictkit/validator-json` on Node, Bun, and Deno. Those jobs must
fail until the exports exist. Do not add a passing placeholder.

The browser job is disabled until the repository variable
`STRICTKIT_BROWSER_CI` is set to `true`. Enable it only after
`build:browser` and `test:browser` Turbo tasks exist and a real
browser runner (for example Vitest Browser or Playwright) is in
place.

Pin GitHub Actions to reviewed commit SHAs.

## 10. First implementation order

1.  Create Core public types.
2.  Implement the in-memory validator registry.
3.  Implement engine registration and lookup.
4.  Implement validation result and diagnostic helpers.
5.  Implement input-size and cancellation handling.
6.  Add a mock validator and Core unit tests.
7.  Implement JSON RFC 8259 adapter.
8.  Add JSON fixtures and conformance tests.
9.  Add package exports for `@strictkit/core` and
    `@strictkit/validator-json`.
10. Add runtime CI jobs that import those exports on Node, Bun, and
    Deno.
11. Add `@strictkit/cli` (`strictkit validate`) for the JSON validator,
    test-first (section 13).
12. Add the aggregate `validator` package.
13. Add a real browser runner, then enable the browser CI job.

## 11. Release gates (Phase 7)

These gates apply when preparing a publishable release candidate
(Phase 7). They are in addition to the Phase 0 CI checks.

A package may be published only when:

-   Build and typecheck pass.
-   Unit tests pass.
-   Required conformance fixtures pass.
-   Package exports work in supported environments.
-   Dependency licenses are reviewed.
-   Security-sensitive parser settings are verified.
-   Supported coverage and limitations are documented.
-   Changesets and release notes are present.

## 12. First milestone

**Milestone:** `@strictkit/core@0.1.0` +
`@strictkit/validator-json@0.1.0`

Expected outcome:

-   A working monorepo.
-   A reusable Core engine.
-   A versioned standard reference model.
-   A stable diagnostics format.
-   A JSON validator tied to RFC 8259.
-   A repeatable conformance test workflow.

**Project rule:** Never trade standards accuracy for a larger validator
count. A small set of well-tested validators is more valuable than a
large catalog with unverified compliance.


## 13. CLI (`@strictkit/cli`) --- test-first plan

**Scope:** a workspace package `@strictkit/cli` that exposes the binary
`strictkit`. The only validator wired in this milestone is
`@strictkit/validator-json` (RFC 8259), reused as is. No new runtime
dependencies. Globbing uses `node:fs` (a small walker; `fs.glob` is not
available on the Node 20 CI matrix). Packages are not published yet;
`pnpm exec strictkit` works in this repo once the package is a root
workspace dependency.

### 13.1 Command

``` text
strictkit validate [--max-depth N] [--max-input-size SIZE]
                   [--strict|--no-strict] [--format text|github]
                   <globs...>
```

| Item | Contract |
| --- | --- |
| Exit 0 | Every matched file has `result.valid === true`. Warnings do not fail the run. |
| Exit 1 | At least one file is invalid (`result.valid === false`), and there was no usage or IO error. |
| Exit 2 | Usage error (missing command or globs, unknown flag, invalid flag value, both `--strict` and `--no-strict`) or IO error (a literal path does not exist, a glob matches nothing, a file cannot be read). If both invalid files and IO errors occur, exit 2. |
| `--max-depth N` | Forwarded to `ValidationOptions.maxDepth`. `N` is a non-negative safe integer. Default is the core default (512). |
| `--max-input-size SIZE` | Forwarded to `maxInputSize`. `SIZE` is a non-negative safe integer in bytes. Default is the core default (10 MiB). |
| `--strict` / `--no-strict` | Forwarded to `strict`. Default is `--strict` (core default `true`). |
| `--format text` | Default. Human-readable PASS/FAIL/WARN lines on stdout; issue details include code, message, and line/column when present. |
| `--format github` | One annotation per issue: `::error file=<path>,line=<line>,col=<column>::<code> <message>` and `::warning file=...`. Omit `line` / `col` when the issue has no location (Core codes such as `core.input-too-large` have no line/col today; JSON parser issues do. Do not change the validator just to add locations). |
| `<globs...>` | One or more file paths, directory paths, or globs relative to the working directory. A directory expands to `**/*.json` under it. Only `*`, `**`, and `?` are required in globs. |
| `--help` / `-h` | Print usage to stdout and exit 0. |
| Processing | Read every matched file (bytes) and call `jsonValidator.validate`. Do not stop at the first invalid file, so CI sees every issue. |

Locations already exist on JSON parser issues (`location.line` 1-based,
`location.column` 1-based). Core engine issues (`core.input-too-large`,
`core.aborted`, `core.timeout`, `core.too-many-issues`) have no location.
Adding locations to those codes is not in scope.

### 13.2 Work order (test-first)

Write the tests listed in 13.3 and commit them while they fail (red).
Only then implement until they pass (green). Do not expand the
package set, the fixture tree, or the runner. Reuse
`conformance/json/fixtures/...` as test inputs.

| Phase | Work | Exit criteria |
| --- | --- | --- |
| A. Plan | This section in `StrictKit-Plan-and-Init.md` | Plan committed on `feature/cli-test-first` |
| B. Red | Package skeleton + the test list in 13.3; `runCli` is an unimplemented stub | `pnpm --filter @strictkit/cli test` fails, and each failure is a wrong exit code or missing output, not a missing test file |
| C. Green | Implement the CLI; hook it into the workspace (`build` / `test` / `lint` / `typecheck`) | `pnpm install`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, and `pnpm test:conformance` all pass |
| D. CI (optional if it fits cleanly) | One step in the existing `repository` job after the build | The step runs `pnpm exec strictkit validate --format github` on a small sample of already-valid fixtures |

### 13.3 Tests to write before implementation

All tests drive `runCli` (and at least one test spawns the `strictkit`
bin) against the existing fixtures. They assert exit codes and, where
noted, stdout/stderr.

**Exit codes**

1. `validate` on `conformance/json/fixtures/valid/object.json` exits 0.
2. `validate` on `conformance/json/fixtures/invalid/leading-zero.json` exits 1.
3. `validate` on a path that does not exist exits 2.
4. No arguments, an unknown flag, `--format` with a bad value, or a
   non-integer `--max-depth` / `--max-input-size` exits 2 and prints
   usage (or an error) to stderr.
5. A glob that matches no files exits 2.

**`--format github`**

6. An invalid file prints `::error file=<path>,line=<line>,col=<column>::<code> <message>`
   (for `leading-zero.json`, code `json.invalid-number`, message
   `Leading zeros are not allowed`).
7. A valid file with a warning (`fixtures/edge/big-integer.json`) exits 0
   and prints `::warning file=<path>,line=<line>,col=<column>::json.unsafe-integer <message>`.
8. `core.input-too-large` (object.json with `--max-input-size 16`) prints
   `::error file=<path>::core.input-too-large ...` with no `line=` / `col=`.

**Flags and globs**

9. `--max-depth 10` on `fixtures/adversarial/depth-10.json` exits 0;
   `--max-depth 9` exits 1 with `json.max-depth-exceeded`.
10. `--max-input-size 16` on `fixtures/valid/object.json` exits 1 with
    `core.input-too-large`.
11. `--strict` on `fixtures/invalid/duplicate-key.json` exits 1 with
    `json.duplicate-key`; `--no-strict` on the same file exits 0 and
    may report that code as a warning.
12. Glob `conformance/json/fixtures/valid/*.json` exits 0. A glob that
    includes an invalid fixture exits 1.

**The eight worked examples (section 13.4)**

13. Each PASS example exits 0. Each FAIL example, with the options in
    the table, exits 1 and reports the expected issue code.

### 13.4 PASS / FAIL examples (validator result)

These are existing conformance fixtures. A FAIL input is still a
passing CI test when the expected error code matches. The CLI uses the
same `result.valid` rule: warnings do not change the exit code.

**PASS (`result.valid === true`, CLI exit 0)**

| Id / file | Input | Expected | Why |
| --- | --- | --- | --- |
| `object` --- `fixtures/valid/object.json` | `{"name": "StrictKit", "tags": ["json", "rfc8259"], "nested": {"ok": true, "none": null}}` | `valid: true`, no errors or warnings | Ordinary RFC 8259 §4 object. Reused as a FAIL when size-limited. |
| `whitespace` --- `fixtures/valid/whitespace.json` | Array `[1, 2]` with space, tab, CR, and LF around tokens | `valid: true` | RFC 8259 §2: only those four whitespace characters are insignificant. |
| `big-integer` --- `fixtures/edge/big-integer.json` | `[9007199254740993]` | `valid: true`, warning `json.unsafe-integer` --- "Integer is outside [-(2**53)+1, (2**53)-1] and may lose precision" | Grammatical §6 integer outside the JS safe-integer range. A warning does not fail the input or the CLI. |
| `depth-10-at-limit` --- `fixtures/adversarial/depth-10.json` with `--max-depth 10` | ` harmon` (10 nested arrays) | `valid: true` | Nesting equal to `maxDepth` is allowed. The core default is 512. |

**FAIL (`result.valid === false`, CLI exit 1)**

| Id / file | Input | Expected | Why |
| --- | --- | --- | --- |
| `trailing-comma-array` --- `fixtures/invalid/trailing-comma-array.json` | `[1, 2,]` | error `json.unexpected-character` --- "Unexpected character ']'. Expected a JSON value" | Trailing commas are not in the RFC 8259 grammar. Parsing stops at the first syntax error. |
| `leading-zero` --- `fixtures/invalid/leading-zero.json` | `[01]` | error `json.invalid-number` --- "Leading zeros are not allowed" (RFC §6) | `01` is not a legal number. |
| `duplicate-key` --- `fixtures/invalid/duplicate-key.json` | `{"a": 1, "a": 2}` | error `json.duplicate-key` --- "Duplicate object member name" (RFC §4) under default `--strict` | `--no-strict` on the same file is a PASS (`valid: true`, warning `json.duplicate-key`). |
| `input-too-large` --- same file as `object`, `--max-input-size 16` | the 89-byte `object.json` | error `core.input-too-large` --- "Input exceeds maxInputSize (16 bytes)" | Core enforces the size limit before the JSON parser runs. No line/column. |

### 13.5 CI usage snippet

The existing `repository` job already uses SHA-pinned `pnpm/action-setup`
and `actions/setup-node` with `cache: pnpm`. A consumer repo (and this
repo's optional sample step) can wire the CLI like this, after the
package is built or installed:

``` yaml
- uses: pnpm/action-setup@fc06bc1257f339d1d5d8b3a19a8cae5388b55320 # v4.4.0
- uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0
  with:
    node-version: 22
    cache: pnpm
- run: pnpm install --frozen-lockfile
- run: pnpm build   # skip when @strictkit/cli is installed from the registry
- run: pnpm exec strictkit validate --format github "conformance/json/fixtures/valid/*.json"
```

`--format github` turns each issue into an Actions annotation. Exit 1
fails the step when any file is invalid; exit 2 fails it on usage or IO
errors.

### 13.6 Acceptance criteria

- `@strictkit/cli` is a workspace package with a `strictkit` bin, ESM,
  `engines.node` `>=20`, and scripts `build`, `test`, `typecheck`, `lint`,
  `clean`, matching the existing packages.
- The command in 13.1 honors the exit codes, flags, glob rules, and
  formats above.
- The tests in 13.3 failed before the implementation and pass after it.
- `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, and
  `pnpm test:conformance` pass on the branch.
- Existing conformance fixtures and `run-conformance.mjs` are unchanged.
- No new runtime dependencies unless a gap in `node:fs` cannot be
  filled with a small helper (none is expected).
- `validator-json` is not modified to add locations; the CLI omits
  `line` / `col` when they are absent.

### 13.7 Files expected (keep the diff small)

- `StrictKit-Plan-and-Init.md` (this section)
- `packages/cli/` (package.json, tsconfigs, `src/`, `test/`)
- Root `package.json` (workspace devDependency + lockfile)
- Root `README.md` (short CLI pointer)
- `.github/workflows/ci.yml` (optional sample step in phase D)

Do not add a parallel `examples/` tree or new conformance fixtures.
## 17. Validator: XML (XML 1.0 Fifth Edition, well-formedness)

**Standard:** Extensible Markup Language (XML) 1.0 (Fifth Edition), W3C
Recommendation 26 November 2008. Registry entry `xml-1.0-5e`.

**Package:** `@strictkit/validator-xml`. Parser strategy (section 2): a
project-owned, non-validating well-formedness checker. The candidate
adapter, saxes, mismatched 383 of the 1259 selected W3C suite tests
because it does not parse the internal DTD subset (entity declarations,
attribute-list declarations, parameter entities), so it cannot enforce
the entity well-formedness constraints. Section 8 also requires that
external entities and external DTD subsets are never loaded, which a
project-owned checker guarantees by construction.

### 17.1 Scope

In scope (a non-validating processor, §5.1):

- Every production of §2 to §4: XML and text declarations, prolog,
  comments, processing instructions (target `xml` reserved), CDATA
  sections, elements and attributes, character and entity references,
  and the full syntax of the internal DTD subset (element, attribute
  list, entity and notation declarations, parameter-entity references
  between declarations).
- Every well-formedness constraint (WFC): Element Type Match, Unique
  Att Spec, No External Entity References, No `<` in Attribute Values,
  Legal Character, Entity Declared, Parsed Entity, No Recursion, PEs in
  Internal Subset.
- Internal general entities are expanded and their replacement text
  must itself be well-formed content; internal parameter entities
  referenced between declarations are expanded and parsed.
- Attribute values are normalized (§3.3.3) and defaults declared in
  the internal subset are applied.
- Resource limits: `maxDepth` bounds element nesting
  (`xml.max-depth-exceeded`); entity expansion is capped
  (`xml.entity-expansion-limit`) against "billion laughs" input.
- `Uint8Array` input: UTF-8 (default), UTF-16 with a byte order mark,
  and other encodings named by the encoding declaration when the
  runtime's `TextDecoder` supports them; undecodable input is
  `xml.invalid-encoding`.

Out of scope: validity (DTD content models, ID/IDREF), external
entities and external DTD subsets (never fetched; per §4.4.3 and §5.1
undeclared entities are then not an error unless `standalone="yes"`),
conditional sections (external subset only), XML 1.1, Namespaces in
XML, and canonical output.

Processing stops at the first fatal error (§1.2: a processor must not
continue normal processing after one), so there is at most one error.
`strict` has no effect. `data` is the document tree:
`{ version, encoding?, standalone?, doctype?, root }` where an element
is `{ name, attributes, children }` and a child is an element or a
text string (CDATA sections merged into text, comments and processing
instructions dropped).

### 17.2 Test list (written before the implementation)

PASS:

1. `<a/>` is valid, `data.root.name` is `a`
2. `<?xml version="1.0"?><!DOCTYPE a [<!ENTITY e "x&#38;#38;y">]><a>&e;</a>`
   gives root text `x&y` (the character reference is expanded at
   declaration, so the replacement text is `x&#38;y`; see §4.6. The
   first draft used `x&#38;y`, whose replacement text `x&y` is not
   well-formed content.)
3. `<!ATTLIST a b CDATA "d" c NMTOKEN #IMPLIED>` with `<a c=" t ">`
   gives attributes `{ c: "t", b: "d" }`
4. CDATA, comments and processing instructions; `<![CDATA[<x>]]>` is
   text `<x>`
5. UTF-16 bytes with a byte order mark are valid
6. `<!ENTITY e "<b/>">` and `<a>&e;</a>` gives a `b` child
7. `&#x10000;` is the character U+10000

FAIL:

8. `<a></b>` is `xml.mismatched-tag` at line 1 column 4
9. `<a>` is `xml.unclosed-element`
10. `<a b="1" b="2"/>` is `xml.duplicate-attribute`
11. `<a>&x;</a>` is `xml.undefined-entity`
12. `<!ENTITY e "&#60;">` and `<a b="&e;"/>` is `xml.lt-in-attribute`
13. `<!ENTITY e "&e;">` and `<a>&e;</a>` is `xml.recursive-entity`
14. a billion-laughs document is `xml.entity-expansion-limit`
15. `<a>]]></a>` is `xml.cdata-end-in-text`; `<a/>x` is
    `xml.content-after-root`; an empty document is `xml.missing-root`
16. U+0001 in content is `xml.invalid-character`; `&#0;` is
    `xml.invalid-character-reference`
17. nesting deeper than `maxDepth` is `xml.max-depth-exceeded`
18. `<?xml version="2.0"?><a/>` is `xml.invalid-xml-declaration`;
    `<a/><?xml version="1.0"?>` is `xml.reserved-pi-target`
19. invalid UTF-8 bytes are `xml.invalid-encoding`

Conformance evidence (`pnpm test:conformance`):

- `conformance/xml/manifest.json`: project-owned fixtures (valid,
  invalid, edge, adversarial) with exact expected codes.
- `conformance/xml/vendor/xmlts`: the W3C XML Conformance Test Suite
  (xmlts20130923), only the tests that apply to a non-validating XML
  1.0 Fifth Edition processor without external entities (no
  `RECOMMENDATION` other than XML1.0, `ENTITIES="none"`, no `error`
  type, edition 5 when listed): 1259 tests. `not-wf` tests must be
  rejected; `valid` and `invalid` tests (well-formed by definition)
  must be accepted. Recorded deviations live in `deviations.json`.

Result (green): 24/24 unit tests, 35/35 project fixtures, and 1259/1259
W3C tests (not-wf=863 rejected, valid=269 and invalid=127 accepted)
with no deviations. Two fixes came from the suite: character
references may have any number of leading zeros, and a UTF-16 byte
order mark must not contradict the encoding declaration.

Review round 1 (PR #7): entity nesting is capped at 64 levels, maxDepth
is clamped to 1000, and a call-stack overflow becomes
`xml.max-depth-exceeded` instead of a thrown RangeError. The W3C
selection now also takes the 383 `XML1.0-errata4e` (EDITION 5) tests:
1642/1642 (not-wf=924, valid=579, invalid=139), no deviations.
