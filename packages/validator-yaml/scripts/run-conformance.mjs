// Conformance evidence runner. Executes, against the built public export:
//   1. conformance/yaml/manifest.json (project-owned fixtures)
//   2. conformance/yaml/vendor/yaml-test-suite (official suite, MIT; data-2022-01-17)
// and prints which suites ran and their results.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { yamlValidator } from "@strictly-validator-kit/validator-yaml";

const suiteDir = fileURLToPath(
  new URL("../../../conformance/yaml/", import.meta.url),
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

/** Deep equality for JSON-like data; object key order is ignored. */
function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return (
    ka.length === kb.length &&
    ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]))
  );
}

/** Parses a stream of concatenated JSON texts (one per YAML document). */
function parseJsonStream(text) {
  const values = [];
  let i = 0;
  const skipSpace = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  skipSpace();
  while (i < text.length) {
    const start = i;
    let depth = 0;
    let inString = false;
    for (; i < text.length; i++) {
      const c = text[i];
      if (inString) {
        if (c === "\\") i++;
        else if (c === '"') {
          inString = false;
          if (depth === 0) {
            i++;
            break;
          }
        }
      } else if (c === '"') inString = true;
      else if (c === "{" || c === "[") depth++;
      else if (c === "}" || c === "]") {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      } else if (depth === 0 && /\s/.test(c)) break;
    }
    values.push(JSON.parse(text.slice(start, i)));
    skipSpace();
  }
  return values;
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
    const result = await yamlValidator.validate(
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

// 2. yaml-test-suite: error cases rejected, others accepted with matching data.
{
  const vendorDir = path.join(suiteDir, "vendor", "yaml-test-suite");
  const testDir = path.join(vendorDir, "tests");
  const deviations = readJson(path.join(vendorDir, "deviations.json"));
  const ids = [];
  for (const id of fs.readdirSync(testDir).sort()) {
    if (fs.existsSync(path.join(testDir, id, "in.yaml"))) ids.push(id);
    else
      for (const sub of fs.readdirSync(path.join(testDir, id)).sort())
        ids.push(`${id}/${sub}`);
  }
  const failures = [];
  const counts = { accept: 0, reject: 0 };
  for (const id of ids) {
    const dir = path.join(testDir, id);
    const shouldFail = fs.existsSync(path.join(dir, "error"));
    counts[shouldFail ? "reject" : "accept"]++;
    const result = await yamlValidator.validate(
      readBytes(path.join(dir, "in.yaml")),
    );
    let problem = null;
    if (shouldFail && result.valid) problem = "must be rejected";
    else if (!shouldFail && !result.valid)
      problem = `must be accepted, got ${JSON.stringify(codesOf(result.errors))}`;
    else if (!shouldFail && fs.existsSync(path.join(dir, "in.json"))) {
      const expected = parseJsonStream(
        fs.readFileSync(path.join(dir, "in.json"), "utf8"),
      );
      const actual =
        result.data === undefined
          ? undefined
          : JSON.parse(JSON.stringify(result.data));
      if (!deepEqual(actual, expected))
        problem = `data ${JSON.stringify(result.data)} != ${JSON.stringify(expected)}`;
    }
    if (deviations[id]) {
      if (!problem)
        failures.push(`${id}: listed as a deviation but now conforms`);
    } else if (problem) failures.push(`${id}: ${problem}`);
  }
  for (const id of Object.keys(deviations)) {
    if (!ids.includes(id)) failures.push(`deviation for missing case: ${id}`);
  }
  report.push({
    suite:
      "yaml-test-suite@data-2022-01-17 (error cases rejected, others accepted with matching in.json)",
    source: "official (MIT)",
    cases: ids.length,
    detail: `accept=${counts.accept} reject=${counts.reject}, deviations=${Object.keys(deviations).length}`,
    failures,
  });
}

console.log(
  `Validator: ${yamlValidator.id} — ${yamlValidator.standard.version}`,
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
