// Conformance evidence runner. Executes, against the built public export:
//   1. conformance/xml/manifest.json (project-owned fixtures)
//   2. conformance/xml/vendor/xmlts (W3C XML Conformance Test Suite subset)
// and prints which suites ran and their results.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { xmlValidator } from "@strictly-validator-kit/validator-xml";

const suiteDir = fileURLToPath(
  new URL("../../../conformance/xml/", import.meta.url),
);
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const readBytes = (file) => new Uint8Array(fs.readFileSync(file));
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

// 1. Project-owned fixtures.
{
  const manifest = readJson(path.join(suiteDir, "manifest.json"));
  const failures = [];
  const referenced = new Set();
  for (const testCase of manifest.cases) {
    referenced.add(path.normalize(testCase.file));
    const file = path.join(suiteDir, testCase.file);
    if (!fs.existsSync(file)) {
      failures.push(`${testCase.id}: missing fixture ${testCase.file}`);
      continue;
    }
    const result = await xmlValidator.validate(
      readBytes(file),
      testCase.options,
    );
    const problem = mismatch(result, testCase.expect);
    if (problem) failures.push(`${testCase.id}: ${problem}`);
  }
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [path.relative(suiteDir, full)];
    });
  for (const file of walk(path.join(suiteDir, "fixtures"))) {
    if (!referenced.has(path.normalize(file)))
      failures.push(`unreferenced fixture: ${file}`);
  }
  report.push({
    suite: manifest.suite,
    source: manifest.source,
    cases: manifest.cases.length,
    failures,
  });
}

// 2. W3C suite: not-wf must be rejected; valid and invalid must be accepted.
{
  const vendorDir = path.join(suiteDir, "vendor", "xmlts");
  const { tests } = readJson(path.join(vendorDir, "tests.json"));
  const deviations = readJson(path.join(vendorDir, "deviations.json"));
  const failures = [];
  const counts = { "not-wf": 0, valid: 0, invalid: 0 };
  const used = new Set();
  for (const test of tests) {
    counts[test.type]++;
    const result = await xmlValidator.validate(
      readBytes(path.join(vendorDir, "xmlconf", test.file)),
    );
    const shouldFail = test.type === "not-wf";
    let problem = null;
    if (shouldFail && result.valid) problem = "must be rejected (not-wf)";
    else if (!shouldFail && !result.valid)
      problem = `must be accepted (${test.type}), got ${JSON.stringify(
        result.errors.map((e) => `${e.code}: ${e.message}`),
      )}`;
    if (Object.hasOwn(deviations, test.id)) {
      used.add(test.id);
      if (!problem)
        failures.push(`${test.id}: listed in deviations.json but now passes`);
      continue;
    }
    if (problem) failures.push(`${test.id} [${test.file}]: ${problem}`);
  }
  for (const id of Object.keys(deviations))
    if (!used.has(id)) failures.push(`deviation for unknown test ${id}`);
  report.push({
    suite: `W3C xmlts20130923 (XML 1.0 5th ed., non-validating, no external entities)`,
    source: "official (W3C test suite license)",
    cases: tests.length,
    detail: `not-wf=${counts["not-wf"]} valid=${counts.valid} invalid=${counts.invalid}, deviations=${Object.keys(deviations).length}`,
    failures,
  });
}

let failed = false;
for (const entry of report) {
  console.log(
    `Suite ${entry.suite} [${entry.source}]: ${entry.cases} cases${entry.detail ? ` (${entry.detail})` : ""}, failures: ${entry.failures.length}`,
  );
  for (const failure of entry.failures) console.log(`- ${failure}`);
  if (entry.failures.length) failed = true;
}
process.exit(failed ? 1 : 0);
