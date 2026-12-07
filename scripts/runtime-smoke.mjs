const PACKAGES = [
  "@strictly-validator-kit/core",
  "@strictly-validator-kit/validator-json",
  "@strictly-validator-kit/validator-uri",
  "@strictly-validator-kit/validator-toml",
  "@strictly-validator-kit/validator-yaml",
  "@strictly-validator-kit/validator-json-schema",
  "@strictly-validator-kit/validator-xml",
  "@strictly-validator-kit/validator",
];

function getRuntimeArg() {
  if (typeof Deno !== "undefined") {
    return Deno.args[0];
  }
  return process.argv[2];
}

function exit(code) {
  if (typeof Deno !== "undefined") {
    Deno.exit(code);
  }
  process.exit(code);
}

function runtimeExportNames(mod) {
  return Object.keys(mod).filter(
    (name) => name !== "default" || mod[name] != null,
  );
}

const runtime = getRuntimeArg();
if (typeof runtime !== "string" || !["node", "bun", "deno"].includes(runtime)) {
  console.error(`Unknown or missing runtime: ${runtime}`);
  exit(1);
}

const failures = [];

for (const name of PACKAGES) {
  try {
    const mod = await import(name);
    const exports = runtimeExportNames(mod);
    if (exports.length === 0) {
      failures.push(`${name} imported but has no runtime exports`);
      continue;
    }
    console.log(`${name} exports: ${exports.join(", ")}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push(`${name} could not be imported: ${message}`);
  }
}

if (failures.length) {
  console.error("Runtime smoke test failed:");
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  exit(1);
}

console.log(`Runtime smoke test passed on ${runtime}`);
