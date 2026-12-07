// Conformance evidence runner. Executes, against the built public export:
//   1. conformance/uri/manifest.json (project-owned cases, inline input)
//   2. conformance/uri/vendor/rfc3986-examples.json (examples printed in RFC 3986)
// and prints which suites ran and their results.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  resolveReference,
  uriReferenceValidator,
  uriValidator,
} from "@strictly-validator-kit/validator-uri";

const suiteDir = fileURLToPath(
  new URL("../../../conformance/uri/", import.meta.url),
);
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const codesOf = (issues) => issues.map((issue) => issue.code);
const sameCodes = (actual, expected = []) =>
  actual.length === expected.length &&
  actual.every((code, i) => code === expected[i]);
const validators = {
  uri: uriValidator,
  "uri-reference": uriReferenceValidator,
};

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

// 1. Project-owned cases.
{
  const manifest = readJson(`${suiteDir}manifest.json`);
  const failures = [];
  const ids = new Set();
  for (const testCase of manifest.cases) {
    if (ids.has(testCase.id)) failures.push(`duplicate id: ${testCase.id}`);
    ids.add(testCase.id);
    const validator = validators[testCase.validator];
    if (!validator) {
      failures.push(`${testCase.id}: unknown validator ${testCase.validator}`);
      continue;
    }
    const result = await validator.validate(testCase.input, testCase.options);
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

// 2. RFC 3986 examples: printed URIs must be accepted; §5.4 resolution must match.
{
  const vendor = readJson(`${suiteDir}vendor/rfc3986-examples.json`);
  const deviations = vendor.deviations;
  const failures = [];
  let uriCount = 0;
  let resolutionCount = 0;
  for (const [section, uris] of Object.entries(vendor.uri)) {
    for (const uri of uris) {
      uriCount++;
      const name = `§${section} ${uri}`;
      if (deviations[name]) continue;
      const result = await uriValidator.validate(uri);
      if (!result.valid)
        failures.push(
          `${name}: must be accepted, got ${codesOf(result.errors)}`,
        );
    }
  }
  const { base, ...sections } = vendor.resolution;
  for (const [section, pairs] of Object.entries(sections)) {
    for (const [reference, expected] of pairs) {
      resolutionCount++;
      const name = `§${section} "${reference}"`;
      if (deviations[name]) continue;
      let actual;
      try {
        actual = resolveReference(base, reference);
      } catch (error) {
        actual = `threw ${error.message}`;
      }
      if (actual !== expected)
        failures.push(`${name}: expected ${expected}, got ${actual}`);
    }
  }
  report.push({
    suite: "RFC 3986 printed examples",
    source: "IETF RFC text",
    cases: uriCount + resolutionCount,
    detail: `uri=${uriCount} resolution=${resolutionCount}, deviations=${Object.keys(deviations).length}`,
    failures,
  });
}

console.log(`Validator: ${uriValidator.id} — ${uriValidator.standard.version}`);
let failed = 0;
for (const entry of report) {
  console.log(
    `Suite ${entry.suite} [${entry.source}]: ${entry.cases} cases` +
      (entry.detail ? ` (${entry.detail})` : "") +
      `, failures: ${entry.failures.length}`,
  );
  for (const failure of entry.failures) console.error(`- ${failure}`);
  failed += entry.failures.length;
}
if (failed) process.exit(1);
console.log("Conformance suites passed.");
