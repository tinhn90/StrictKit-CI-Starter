import fs from "node:fs";
import path from "node:path";

const requiredPaths = [
  "package.json",
  "pnpm-workspace.yaml",
  "pnpm-lock.yaml",
  "turbo.json",
  "tsconfig.base.json",
  "packages/core/package.json",
  "packages/validator-json/package.json",
  "standards/registry",
  "conformance/json",
];

const requiredRootScripts = [
  "build",
  "test",
  "test:conformance",
  "typecheck",
  "lint",
];

const ignoredDirEntries = new Set([".gitkeep", ".DS_Store"]);

function isNonEmptyDir(dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return false;
  }
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .some((entry) => !ignoredDirEntries.has(entry.name));
}

let failed = false;

function fail(message) {
  console.error(message);
  failed = true;
}

const missing = requiredPaths.filter((entry) => !fs.existsSync(entry));
if (missing.length) {
  fail("StrictKit initialization check failed:");
  for (const entry of missing) {
    console.error(`- Missing: ${entry}`);
  }
}

if (fs.existsSync("conformance") && fs.statSync("conformance").isDirectory()) {
  for (const entry of fs.readdirSync("conformance", { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join("conformance", entry.name);
    if (!isNonEmptyDir(dir)) {
      fail(
        `${dir} exists but is empty. Add fixtures or remove the directory.`
      );
    }
  }
}

if (fs.existsSync("package.json")) {
  try {
    const rootManifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
    if (!rootManifest.private) {
      fail("Root package.json must be private.");
    }
    if (
      !rootManifest.packageManager ||
      !String(rootManifest.packageManager).startsWith("pnpm@")
    ) {
      fail(
        'Root package.json must set "packageManager" to a pinned pnpm version (for example, pnpm@10.0.0).'
      );
    }
    const scripts = rootManifest.scripts ?? {};
    const missingScripts = requiredRootScripts.filter((name) => !scripts[name]);
    if (missingScripts.length) {
      fail(
        `Root package.json is missing required scripts: ${missingScripts.join(", ")}`
      );
    }
  } catch (error) {
    fail(`Invalid package.json: ${error.message}`);
  }
}

if (fs.existsSync("packages") && fs.statSync("packages").isDirectory()) {
  for (const entry of fs.readdirSync("packages", { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join("packages", entry.name, "package.json");
    if (!fs.existsSync(manifestPath)) {
      console.warn(
        `Skipping ${path.join("packages", entry.name)}: no package.json yet.`
      );
      continue;
    }
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (!manifest.name || !manifest.version) {
        throw new Error("manifest requires name and version");
      }
    } catch (error) {
      fail(`Invalid ${manifestPath}: ${error.message}`);
    }
  }
}

if (failed) {
  process.exit(1);
}

console.log("StrictKit repository structure is valid.");
