// Conformance evidence runner. Executes, against the built public export:
//   1. conformance/toml/manifest.json (project-owned fixtures)
//   2. conformance/toml/vendor/toml-test (official suite, MIT; TOML 1.0.0 file list)
// and prints which suites ran and their results.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tomlValidator } from "@strictly-validator-kit/validator-toml";

const suiteDir = fileURLToPath(
  new URL("../../../conformance/toml/", import.meta.url),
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
    const result = await tomlValidator.validate(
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

// 2. toml-test: valid/ must be accepted with matching data, invalid/ must be rejected.
{
  const vendorDir = path.join(suiteDir, "vendor", "toml-test");
  const testDir = path.join(vendorDir, "tests");
  const deviations = readJson(path.join(vendorDir, "deviations.json"));
  const files = fs
    .readFileSync(path.join(testDir, "files-toml-1.0.0"), "utf8")
    .split("\n")
    .filter((name) => name.endsWith(".toml"));
  const failures = [];
  const counts = { valid: 0, invalid: 0 };
  for (const name of files) {
    const kind = name.startsWith("valid/") ? "valid" : "invalid";
    counts[kind]++;
    const result = await tomlValidator.validate(
      readBytes(path.join(testDir, name)),
    );
    let problem = null;
    if (kind === "invalid" && result.valid) problem = "must be rejected";
    if (kind === "valid") {
      if (!result.valid)
        problem = `must be accepted, got ${JSON.stringify(result.errors.map((e) => e.message))}`;
      else {
        const expected = readJson(
          path.join(testDir, name.replace(/\.toml$/, ".json")),
        );
        problem = compare(result.data, expected, "");
      }
    }
    const deviation = deviations[name];
    if (deviation) {
      if (!problem)
        failures.push(`${name}: listed as a deviation but now conforms`);
    } else if (problem) failures.push(`${name}: ${problem}`);
  }
  for (const name of Object.keys(deviations)) {
    if (!files.includes(name))
      failures.push(`deviation for missing file: ${name}`);
  }
  report.push({
    suite:
      "toml-test@v2.2.0 files-toml-1.0.0 (valid accepted with matching data, invalid rejected)",
    source: "official (MIT)",
    cases: files.length,
    detail: `valid=${counts.valid} invalid=${counts.invalid}, deviations=${Object.keys(deviations).length}`,
    failures,
  });
}

/** Compares parsed data with toml-test's tagged JSON; returns a mismatch message or null. */
function compare(actual, expected, where) {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length)
      return `${where}: expected array of ${expected.length}`;
    for (let i = 0; i < expected.length; i++) {
      const problem = compare(actual[i], expected[i], `${where}/${i}`);
      if (problem) return problem;
    }
    return null;
  }
  if (
    typeof expected.type === "string" &&
    typeof expected.value === "string" &&
    Object.keys(expected).length === 2
  ) {
    return compareLeaf(actual, expected, where);
  }
  if (typeof actual !== "object" || actual === null || Array.isArray(actual))
    return `${where}: expected table`;
  const keys = Object.keys(expected).sort();
  const actualKeys = Object.keys(actual).sort();
  if (JSON.stringify(keys) !== JSON.stringify(actualKeys))
    return `${where}: keys ${JSON.stringify(actualKeys)} != ${JSON.stringify(keys)}`;
  for (const key of keys) {
    const problem = compare(actual[key], expected[key], `${where}/${key}`);
    if (problem) return problem;
  }
  return null;
}

function compareLeaf(actual, { type, value }, where) {
  const bad = `${where}: expected ${type} ${value}, got ${typeof actual === "bigint" ? `${actual}n` : JSON.stringify(actual)}`;
  switch (type) {
    case "string":
      return actual === value ? null : bad;
    case "bool":
      return actual === (value === "true") ? null : bad;
    case "integer":
      return (typeof actual === "bigint" || Number.isInteger(actual)) &&
        BigInt(actual) === BigInt(value)
        ? null
        : bad;
    case "float": {
      const number = /^[+-]?nan$/.test(value)
        ? Number.NaN
        : Number(value.replace(/inf$/, "Infinity"));
      return typeof actual === "number" &&
        (Object.is(actual, number) || (actual === 0 && number === 0))
        ? null
        : bad;
    }
    case "datetime":
      return actual instanceof Date &&
        actual.getTime() === new Date(value).getTime()
        ? null
        : bad;
    case "datetime-local":
    case "date-local":
    case "time-local":
      return actual instanceof Date && sameLocal(actual.toISOString(), value)
        ? null
        : bad;
    default:
      return `${where}: unknown type ${type}`;
  }
}

/** Local values compare as text, with fractional seconds truncated to milliseconds. */
function sameLocal(actual, expected) {
  const norm = (text) =>
    text
      .replace(/(\.\d{3})\d+/, "$1")
      .replace(/\.(\d{1,2})(?!\d)/, (_, d) => `.${d.padEnd(3, "0")}`)
      .replace(/(:\d{2})(?!\.|\d|:)/, "$1.000");
  return norm(actual) === norm(expected);
}

console.log(
  `Validator: ${tomlValidator.id} — ${tomlValidator.standard.version}`,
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
