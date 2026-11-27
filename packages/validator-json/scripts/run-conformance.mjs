// Conformance evidence runner: executes conformance/json/manifest.json against
// the built public export and prints which suite ran and its results.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { jsonValidator } from "@strictkit/validator-json";

const suiteDir = fileURLToPath(
  new URL("../../../conformance/json/", import.meta.url),
);
const manifest = JSON.parse(
  fs.readFileSync(path.join(suiteDir, "manifest.json"), "utf8"),
);

const failures = [];
const sameCodes = (actual, expected = []) =>
  actual.length === expected.length &&
  actual.every((code, i) => code === expected[i]);

const referenced = new Set();
for (const testCase of manifest.cases) {
  referenced.add(path.normalize(testCase.file));
  const file = path.join(suiteDir, testCase.file);
  if (!fs.existsSync(file)) {
    failures.push(`${testCase.id}: missing fixture ${testCase.file}`);
    continue;
  }
  const input = new Uint8Array(fs.readFileSync(file));
  const result = await jsonValidator.validate(input, testCase.options);
  const errors = result.errors.map((issue) => issue.code);
  const warnings = result.warnings.map((issue) => issue.code);
  const { expect } = testCase;
  if (
    result.valid !== expect.valid ||
    !sameCodes(errors, expect.errors) ||
    !sameCodes(warnings, expect.warnings)
  ) {
    failures.push(
      `${testCase.id}: expected valid=${expect.valid} errors=[${expect.errors ?? []}] warnings=[${expect.warnings ?? []}], ` +
        `got valid=${result.valid} errors=[${errors}] warnings=[${warnings}]`,
    );
  }
}

// Every fixture on disk must be covered by the manifest.
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [path.relative(suiteDir, full)];
  });
for (const file of walk(path.join(suiteDir, "fixtures"))) {
  if (!referenced.has(path.normalize(file)))
    failures.push(`unreferenced fixture: ${file}`);
}

const total = manifest.cases.length;
console.log(
  `Conformance suite: ${manifest.suite} (source: ${manifest.source}, standard: ${manifest.standard})`,
);
console.log(
  `Validator: ${jsonValidator.id} — ${jsonValidator.standard.version}`,
);
console.log(`Cases: ${total}, failures: ${failures.length}`);
if (failures.length) {
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log("Conformance suite passed.");
