// Conformance evidence runner. Executes, against the built public export:
//   1. conformance/json/manifest.json (project-owned fixtures)
//   2. conformance/json/vendor/JSONTestSuite (community suite, MIT)
// and prints which suites ran and their results.
// `--update-snapshot` rewrites the JSONTestSuite i_* snapshot.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { jsonValidator } from "@strictly-validator-kit/validator-json";

const suiteDir = fileURLToPath(
  new URL("../../../conformance/json/", import.meta.url),
);
const updateSnapshot = process.argv.includes("--update-snapshot");
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const readBytes = (file) => new Uint8Array(fs.readFileSync(file));
const codesOf = (issues) => issues.map((issue) => issue.code);
const sameCodes = (actual, expected = []) =>
  actual.length === expected.length &&
  actual.every((code, i) => code === expected[i]);
const countCodes = (codes) => {
  const counts = {};
  for (const code of codes) counts[code] = (counts[code] ?? 0) + 1;
  return counts;
};
const sameCounts = (a, b) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([code, n]) => b[code] === n);

/** Compares a result with { valid, errors?, errorCounts?, warnings? }; returns a mismatch message or null. */
function mismatch(result, expect) {
  const errors = codesOf(result.errors);
  const warnings = codesOf(result.warnings);
  const errorsOk = expect.errorCounts
    ? sameCounts(countCodes(errors), expect.errorCounts)
    : sameCodes(errors, expect.errors);
  if (
    result.valid === expect.valid &&
    errorsOk &&
    sameCodes(warnings, expect.warnings)
  ) {
    return null;
  }
  const shown = (codes) => JSON.stringify(countCodes(codes));
  return (
    `expected ${JSON.stringify(expect)}, ` +
    `got valid=${result.valid} errors=${shown(errors)} warnings=${shown(warnings)}`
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
    const result = await jsonValidator.validate(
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

// 2. JSONTestSuite: y_ must pass, n_ must fail, i_ must match the snapshot.
{
  const vendorDir = path.join(suiteDir, "vendor", "JSONTestSuite");
  const testDir = path.join(vendorDir, "test_parsing");
  const snapshotFile = path.join(vendorDir, "i-snapshot.json");
  const deviations = readJson(path.join(vendorDir, "deviations.json"));
  const snapshot = updateSnapshot ? {} : readJson(snapshotFile);
  const failures = [];
  const files = fs.readdirSync(testDir).sort();
  const counts = { y: 0, n: 0, i: 0 };
  for (const name of files) {
    const kind = name[0];
    if (!(kind in counts)) {
      failures.push(`unexpected file: ${name}`);
      continue;
    }
    counts[kind]++;
    const input = readBytes(path.join(testDir, name));
    const result = await jsonValidator.validate(input);
    const deviation = deviations[name];
    if (deviation) {
      const strictProblem = mismatch(result, deviation.strict);
      const lenient = await jsonValidator.validate(input, { strict: false });
      const lenientProblem = mismatch(lenient, deviation.nonStrict);
      if (strictProblem) failures.push(`${name} (strict): ${strictProblem}`);
      if (lenientProblem)
        failures.push(`${name} (non-strict): ${lenientProblem}`);
    } else if (kind === "y" && !result.valid) {
      failures.push(
        `${name}: must be accepted, got errors ${codesOf(result.errors)}`,
      );
    } else if (kind === "n" && result.valid) {
      failures.push(`${name}: must be rejected`);
    } else if (kind === "i") {
      const actual = {
        valid: result.valid,
        errors: codesOf(result.errors),
        warnings: codesOf(result.warnings),
      };
      if (updateSnapshot) snapshot[name] = actual;
      else if (!snapshot[name])
        failures.push(`${name}: missing from i-snapshot.json`);
      else {
        const problem = mismatch(result, snapshot[name]);
        if (problem)
          failures.push(`${name}: behavior changed from snapshot: ${problem}`);
      }
    }
  }
  for (const name of Object.keys(deviations)) {
    if (!files.includes(name))
      failures.push(`deviation for missing file: ${name}`);
  }
  if (updateSnapshot)
    fs.writeFileSync(snapshotFile, JSON.stringify(snapshot, null, 2) + "\n");
  report.push({
    suite: "JSONTestSuite@1ef36fa (y_ must pass, n_ must fail, i_ snapshot)",
    source: "community (MIT)",
    cases: files.length,
    detail: `y=${counts.y} n=${counts.n} i=${counts.i}, deviations=${Object.keys(deviations).length}`,
    failures,
  });
}

console.log(
  `Validator: ${jsonValidator.id} — ${jsonValidator.standard.version}`,
);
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
