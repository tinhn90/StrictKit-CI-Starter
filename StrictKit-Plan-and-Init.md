# StrictKit --- Project Plan & Initialization

**Document version:** 1.2\
**Status:** Ready to initialize\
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
11. Add the aggregate `validator` package.
12. Add a real browser runner, then enable the browser CI job.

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

## 15. Validator: TOML (TOML 1.0.0)

**Order note:** the remaining MVP validators are delivered URI, TOML,
XML, YAML, then JSON Schema, each on its own branch and pull request,
test-first. URI is section 14 on its own branch.

**Standard:** TOML v1.0.0 (January 2021). Registry entry `toml-1.0.0`.

**Package:** `@strictkit/validator-toml`. Parser adapter (section 2):
[`smol-toml`](https://github.com/squirrelchat/smol-toml) (BSD-3-Clause,
no dependencies, ESM) does the parsing, including table redefinition
rules, integer range, and local dates and times. `smol-toml` implements
TOML **1.1.0**, which accepts syntax that 1.0.0 rejects, so the adapter
adds a small project-owned lexical pass over the accepted text that
rejects 1.1-only syntax and calendar-invalid dates. The pass tracks
strings, comments, headers, arrays, and inline tables only; it is not a
second parser.

### 15.1 Scope

In scope: the whole TOML 1.0.0 document grammar as gated by the vendored
toml-test 1.0.0 file list, plus:

- 1.1-only syntax is an error (`toml.unsupported-syntax`): newlines and
  trailing commas in inline tables, `\x` and `\e` escapes, and times
  without seconds.
- Dates must exist in the calendar (`toml.invalid-date`), for example
  `2023-02-29`.
- `Uint8Array` input must be UTF-8.
- `maxDepth` bounds inline array and table nesting
  (`toml.max-depth-exceeded`).

Out of scope: TOML 1.1.0 (a separate validator if needed), preserving
the integer/float distinction of integral floats in `data` (`1.0`
parses as the number `1`), sub-millisecond time precision in `data`,
and schema or key-naming rules.

`strict` has no effect: TOML 1.0.0 has no optional findings, so every
issue is an error. Parsing stops at the first error.

### 15.2 Issue codes

`toml.invalid-encoding`, `toml.syntax-error` (any grammar or semantic
error reported by the parser, with its line and column),
`toml.unsupported-syntax`, `toml.invalid-date`,
`toml.max-depth-exceeded`, plus Core codes.

### 15.3 Test list (written before the implementation)

PASS:

1. `title = "x"` with a `[owner]` table and `dob = 1979-05-27T07:32:00-08:00`
2. `[[products]]` array of tables, twice
3. dotted keys `a.b.c = 1`
4. `big = 9223372036854775807` (int64 max)
5. `leap = 2024-02-29`
6. `t = 07:32:00` (local time with seconds)

FAIL:

7. `a = 1` then `a = 2` is `toml.syntax-error` (duplicate key) at line 2
8. `[t]` twice is `toml.syntax-error`
9. `x = 9223372036854775808` is `toml.syntax-error` (int64 overflow)
10. `t = { a = 1, }` is `toml.unsupported-syntax` (1.1 trailing comma)
11. `t = {\n a = 1 }` is `toml.unsupported-syntax` (1.1 newline)
12. `s = "\x41"` and `s = "\e"` are `toml.unsupported-syntax`
13. `t = 07:32` is `toml.unsupported-syntax` (1.1 optional seconds)
14. `d = 2023-02-29` is `toml.invalid-date`; `2023-02-29 = 1` stays
    valid (a bare key, not a date)
15. invalid UTF-8 bytes are `toml.invalid-encoding`; nesting deeper
    than `maxDepth` is `toml.max-depth-exceeded`

Conformance evidence (`pnpm test:conformance`):

- `conformance/toml/manifest.json`: project-owned fixtures (valid,
  invalid, edge, adversarial) with exact expected codes.
- `conformance/toml/vendor/toml-test`: the official
  [toml-test](https://github.com/toml-lang/toml-test) suite at tag
  v2.2.0 (MIT), only the files listed in `files-toml-1.0.0`. Every
  `valid/` file must be accepted and its data must match the expected
  JSON; every `invalid/` file must be rejected. Recorded deviations live
  in `deviations.json` with a reason each.
