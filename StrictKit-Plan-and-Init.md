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

## 16. Validator: YAML (YAML 1.2.2)

**Order note:** the remaining MVP validators are delivered URI, TOML,
YAML, XML, then JSON Schema, each on its own branch and pull request,
test-first. YAML moves ahead of XML because its adapter is ready to
gate on the official suite, while XML needs a project-owned
well-formedness checker (see section 17).

**Standard:** YAML Ain't Markup Language version 1.2.2 (October 2021),
core schema (§10.3). Registry entry `yaml-1.2.2`.

**Package:** `@strictkit/validator-yaml`. Parser adapter (section 2):
[`yaml`](https://eemeli.org/yaml/) 2.9.1 (ISC, no dependencies, ESM),
configured with the 1.2 core schema, unique keys, and no YAML 1.1 tag
resolution.

### 16.1 Scope

In scope:

- Every document of a stream (`---` / `...`), with directives
  (`%YAML`, `%TAG`), anchors and aliases, tags, block and flow styles.
- Duplicate mapping keys are errors (§3.2.1.3: keys are unique),
  including equal null keys.
- Unknown tags, including YAML 1.1 tags such as `!!set`, `!!binary`
  and `!!omap`, are valid but warned (`yaml.tag-resolve-failed`); their
  content is loaded as plain data.
- Resource limits: `maxDepth` bounds collection nesting
  (`yaml.max-depth-exceeded`); alias expansion is capped
  (`yaml.alias-limit-exceeded`) against "billion laughs" input.
- `Uint8Array` input: UTF-8, or UTF-16 with a byte order mark.

Out of scope: YAML 1.1 and the JSON / failsafe schemas, schema
validation of the data, UTF-32 input, and `!!merge` (`<<`) keys (YAML
1.1 only; they load as ordinary keys).

`strict` has no effect. Errors from the parser use its stable error
code, converted to kebab case under `yaml.` (for example
`DUPLICATE_KEY` becomes `yaml.duplicate-key`); parser warnings become
warnings the same way. `data` is the array of document values.

### 16.2 Test list (written before the implementation)

PASS:

1. `a: 1\nb: [x, y]\n`, data `[{a: 1, b: ["x", "y"]}]`
2. two documents `--- 1\n--- 2\n`, data `[1, 2]`
3. anchors and aliases `a: &x 1\nb: *x\n`
4. `%YAML 1.2\n---\nk: v\n`
5. `s: !!set {a, b}` is valid with warning `yaml.tag-resolve-failed`
6. `n: 0o17\nf: .inf\nb: true\nx: yes` gives 15, Infinity, true, and
   the string `"yes"` (core schema, not 1.1)

FAIL:

7. `a: 1\na: 2\n` is `yaml.duplicate-key` at line 2
8. `a:\n\t- b\n` (tab indentation) is rejected
9. `[a, b` (unterminated flow sequence) is rejected
10. `a: *missing` is `yaml.bad-alias`
11. a billion-laughs document is `yaml.alias-limit-exceeded`
12. nesting deeper than `maxDepth` is `yaml.max-depth-exceeded`
13. invalid UTF-8 bytes are `yaml.invalid-encoding`

Conformance evidence (`pnpm test:conformance`):

- `conformance/yaml/manifest.json`: project-owned fixtures (valid,
  invalid, edge, adversarial) with exact expected codes.
- `conformance/yaml/vendor/yaml-test-suite`: the official
  [yaml-test-suite](https://github.com/yaml/yaml-test-suite) data
  release `data-2022-01-17` (MIT), keeping `in.yaml`, `in.json`,
  `error`, and `===` per case. Cases with `error` must be rejected;
  the rest must be accepted and, when `in.json` exists, the data must
  equal it (key order ignored). Recorded deviations live in
  `deviations.json` with a reason each.

Result: 31/31 project fixtures and 402/402 suite cases as expected, with
one recorded deviation: `2JQS` (two empty keys) is rejected as a
duplicate key on purpose (16.1). Two suite cases the parser accepts
(`9MMA` directive without a document, `SF5V` repeated `%YAML`) are
caught by the adapter's directive check, and the empty node the parser
creates for a lone `...` marker is not reported as a document.

Review round 1 (PR #5): equal collection keys are rejected as
`yaml.duplicate-key` (structural comparison); `maxDepth` follows
aliases; alias errors carry a location; distinct keys that collide in
`data` warn `yaml.key-collision`; turbo watches `conformance/yaml/**`.
