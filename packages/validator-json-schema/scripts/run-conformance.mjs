// Conformance evidence runner. Executes, against the built public export:
//   1. conformance/json-schema/manifest.json (project-owned cases)
//   2. conformance/json-schema/vendor/JSON-Schema-Test-Suite (official, MIT;
//      release 23.2.0, required tests/draft2020-12, remotes served from memory)
// and prints which suites ran and their results.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createInstanceValidator,
  jsonSchemaValidator,
} from "@strictly-validator-kit/validator-json-schema";

const suiteDir = fileURLToPath(
  new URL("../../../conformance/json-schema/", import.meta.url),
);
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const codesOf = (issues) => issues.map((issue) => issue.code);
const sameCodes = (actual, expected = []) =>
  actual.length === expected.length &&
  actual.every((code, i) => code === expected[i]);

function mismatch(result, expect) {
  const errors = codesOf(result.errors);
  const warnings = codesOf(result.warnings);
  if (
    result.valid === expect.valid &&
    sameCodes(errors, expect.errors) &&
    sameCodes(warnings, expect.warnings)
  ) {
    return null;
  }
  return (
    `expected ${JSON.stringify(expect)}, ` +
    `got valid=${result.valid} errors=${JSON.stringify(errors)} warnings=${JSON.stringify(warnings)}`
  );
}

const report = [];

// 1. Project-owned cases: "schema" validates a schema document,
//    "instance" validates input against an inline schema.
{
  const manifest = readJson(path.join(suiteDir, "manifest.json"));
  const failures = [];
  for (const testCase of manifest.cases) {
    let result;
    try {
      const validator =
        testCase.kind === "schema"
          ? jsonSchemaValidator
          : createInstanceValidator(testCase.schema);
      result = await validator.validate(testCase.input, testCase.options);
    } catch (error) {
      failures.push(`${testCase.id}: threw ${error.message}`);
      continue;
    }
    const problem = mismatch(result, testCase.expect);
    if (problem) failures.push(`${testCase.id}: ${problem}`);
  }
  report.push({
    suite: manifest.suite,
    source: manifest.source,
    cases: manifest.cases.length,
    failures,
  });
}

// 2. JSON-Schema-Test-Suite: every required draft2020-12 test must match its "valid" flag.
{
  const vendorDir = path.join(suiteDir, "vendor", "JSON-Schema-Test-Suite");
  const testDir = path.join(vendorDir, "tests", "draft2020-12");
  const deviations = readJson(path.join(vendorDir, "deviations.json"));
  const schemas = {};
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, `${prefix}${entry.name}/`);
      else
        schemas[`http://localhost:1234/${prefix}${entry.name}`] =
          readJson(full);
    }
  };
  walk(path.join(vendorDir, "remotes"), "");
  const failures = [];
  const seen = new Set();
  let count = 0;
  for (const file of fs
    .readdirSync(testDir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    for (const group of readJson(path.join(testDir, file))) {
      let validator;
      let setupError;
      try {
        validator = createInstanceValidator(group.schema, { schemas });
      } catch (error) {
        setupError = error.message;
      }
      for (const test of group.tests) {
        count++;
        const name = `${file} / ${group.description} / ${test.description}`;
        seen.add(name);
        let problem = null;
        if (setupError) problem = `schema rejected: ${setupError}`;
        else {
          const result = await validator.validate(JSON.stringify(test.data));
          if (result.valid !== test.valid)
            problem = `expected valid=${test.valid}, got ${result.valid} ${JSON.stringify(codesOf(result.errors))}`;
        }
        if (deviations[name]) {
          if (!problem)
            failures.push(`${name}: listed as a deviation but now conforms`);
        } else if (problem) failures.push(`${name}: ${problem}`);
      }
    }
  }
  for (const name of Object.keys(deviations)) {
    if (!seen.has(name)) failures.push(`deviation for missing test: ${name}`);
  }
  report.push({
    suite: "JSON-Schema-Test-Suite@23.2.0 draft2020-12 (required tests)",
    source: "official (MIT)",
    cases: count,
    detail: `deviations=${Object.keys(deviations).length}`,
    failures,
  });
}

console.log(
  `Validator: ${jsonSchemaValidator.id} — ${jsonSchemaValidator.standard.version}`,
);
let failed = 0;
for (const entry of report) {
  console.log(
    `Suite ${entry.suite} [${entry.source}]: ${entry.cases} cases` +
      (entry.detail ? ` (${entry.detail})` : "") +
      `, failures: ${entry.failures.length}`,
  );
  for (const failure of entry.failures.slice(0, 200))
    console.error(`- ${failure}`);
  failed += entry.failures.length;
}
if (failed) process.exit(1);
console.log("Conformance suites passed.");
