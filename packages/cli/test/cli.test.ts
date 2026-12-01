import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const fixture = (...parts: string[]) =>
  path.join("conformance", "json", "fixtures", ...parts);

async function invoke(args: string[], cwd = repoRoot) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(args, {
    cwd,
    stdout: {
      write(chunk) {
        stdout += chunk;
      },
    },
    stderr: {
      write(chunk) {
        stderr += chunk;
      },
    },
  });
  return { code, stdout, stderr };
}

describe("strictkit validate exit codes", () => {
  it("exits 0 when a file is valid", async () => {
    const result = await invoke(["validate", fixture("valid", "object.json")]);
    expect(result.code).toBe(0);
  });

  it("exits 1 when a file is invalid", async () => {
    const result = await invoke([
      "validate",
      fixture("invalid", "leading-zero.json"),
    ]);
    expect(result.code).toBe(1);
  });

  it("exits 2 when a literal path does not exist", async () => {
    const result = await invoke(["validate", "no-such-file.json"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/no-such-file\.json/i);
  });

  it("exits 2 when there are no arguments", async () => {
    const result = await invoke([]);
    expect(result.code).toBe(2);
    expect(result.stderr.length).toBeGreaterThan(0);
  });

  it("exits 2 on an unknown flag", async () => {
    const result = await invoke([
      "validate",
      "--unknown-flag",
      fixture("valid", "object.json"),
    ]);
    expect(result.code).toBe(2);
    expect(result.stderr.length).toBeGreaterThan(0);
  });

  it("exits 2 on a bad --format value", async () => {
    const result = await invoke([
      "validate",
      "--format",
      "xml",
      fixture("valid", "object.json"),
    ]);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/format/i);
  });

  it("exits 2 on a non-integer --max-depth", async () => {
    const result = await invoke([
      "validate",
      "--max-depth",
      "nope",
      fixture("valid", "object.json"),
    ]);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/max-depth/i);
  });

  it("exits 2 on a non-integer --max-input-size", async () => {
    const result = await invoke([
      "validate",
      "--max-input-size",
      "nope",
      fixture("valid", "object.json"),
    ]);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/max-input-size/i);
  });

  it("exits 2 when a glob matches no files", async () => {
    const result = await invoke(["validate", "does-not-exist/*.json"]);
    expect(result.code).toBe(2);
    expect(result.stderr.length).toBeGreaterThan(0);
  });

  it("prints usage and exits 0 for --help", async () => {
    const result = await invoke(["--help"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/strictkit validate/i);
  });
});

describe("strictkit validate --format github", () => {
  it("prints a ::error annotation with line and column for a syntax error", async () => {
    const file = fixture("invalid", "leading-zero.json");
    const result = await invoke(["validate", "--format", "github", file]);
    expect(result.code).toBe(1);
    const output = result.stdout + result.stderr;
    expect(output).toMatch(
      new RegExp(
        `^::error file=${file.replaceAll(".", "\\.")},line=1,col=2::json\\.invalid-number Leading zeros are not allowed\\s*$`,
        "m",
      ),
    );
  });

  it("prints a ::warning annotation and exits 0 for an unsafe integer", async () => {
    const file = fixture("edge", "big-integer.json");
    const result = await invoke(["validate", "--format", "github", file]);
    expect(result.code).toBe(0);
    const output = result.stdout + result.stderr;
    expect(output).toMatch(
      new RegExp(
        `^::warning file=${file.replaceAll(".", "\\.")},line=1,col=2::json\\.unsafe-integer Integer is outside`,
        "m",
      ),
    );
  });

  it("omits line and col for core.input-too-large", async () => {
    const file = fixture("valid", "object.json");
    const result = await invoke([
      "validate",
      "--format",
      "github",
      "--max-input-size",
      "16",
      file,
    ]);
    expect(result.code).toBe(1);
    const output = result.stdout + result.stderr;
    expect(output).toMatch(
      new RegExp(
        `^::error file=${file.replaceAll(".", "\\.")}::core\\.input-too-large Input exceeds maxInputSize \\(16 bytes\\)\\s*$`,
        "m",
      ),
    );
    expect(output).not.toMatch(/core\.input-too-large.*line=/);
  });
});

describe("strictkit validate flags and globs", () => {
  const depth10 = fixture("adversarial", "depth-10.json");

  it("accepts depth-10 at --max-depth 10 and rejects it at 9", async () => {
    const allowed = await invoke(["validate", "--max-depth", "10", depth10]);
    expect(allowed.code).toBe(0);
    const rejected = await invoke(["validate", "--max-depth", "9", depth10]);
    expect(rejected.code).toBe(1);
    expect(rejected.stdout + rejected.stderr).toMatch(
      /json\.max-depth-exceeded/,
    );
  });

  it("rejects object.json at --max-input-size 16 with core.input-too-large", async () => {
    const result = await invoke([
      "validate",
      "--max-input-size",
      "16",
      fixture("valid", "object.json"),
    ]);
    expect(result.code).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/core\.input-too-large/);
  });

  it("treats duplicate keys as an error under --strict and a warning under --no-strict", async () => {
    const file = fixture("invalid", "duplicate-key.json");
    const strict = await invoke(["validate", "--strict", file]);
    expect(strict.code).toBe(1);
    expect(strict.stdout + strict.stderr).toMatch(/json\.duplicate-key/);
    const lenient = await invoke(["validate", "--no-strict", file]);
    expect(lenient.code).toBe(0);
    expect(lenient.stdout + lenient.stderr).toMatch(/json\.duplicate-key/);
  });

  it("exits 0 for the valid/*.json glob and 1 when a glob includes an invalid fixture", async () => {
    const valid = await invoke([
      "validate",
      "conformance/json/fixtures/valid/*.json",
    ]);
    expect(valid.code).toBe(0);
    const mixed = await invoke([
      "validate",
      "conformance/json/fixtures/invalid/leading-zero.json",
      "conformance/json/fixtures/valid/*.json",
    ]);
    expect(mixed.code).toBe(1);
  });
});

describe("eight plan examples", () => {
  it.each([
    {
      id: "object",
      args: ["validate", fixture("valid", "object.json")],
    },
    {
      id: "whitespace",
      args: ["validate", fixture("valid", "whitespace.json")],
    },
    {
      id: "big-integer",
      args: ["validate", fixture("edge", "big-integer.json")],
    },
    {
      id: "depth-10-at-limit",
      args: [
        "validate",
        "--max-depth",
        "10",
        fixture("adversarial", "depth-10.json"),
      ],
    },
  ])("PASS $id exits 0", async ({ args }) => {
    expect((await invoke(args)).code).toBe(0);
  });

  it.each([
    {
      id: "trailing-comma-array",
      args: ["validate", fixture("invalid", "trailing-comma-array.json")],
      code: "json.unexpected-character",
    },
    {
      id: "leading-zero",
      args: ["validate", fixture("invalid", "leading-zero.json")],
      code: "json.invalid-number",
    },
    {
      id: "duplicate-key",
      args: ["validate", fixture("invalid", "duplicate-key.json")],
      code: "json.duplicate-key",
    },
    {
      id: "input-too-large",
      args: [
        "validate",
        "--max-input-size",
        "16",
        fixture("valid", "object.json"),
      ],
      code: "core.input-too-large",
    },
  ])("FAIL $id exits 1 with $code", async ({ args, code }) => {
    const result = await invoke(args);
    expect(result.code).toBe(1);
    expect(result.stdout + result.stderr).toMatch(
      new RegExp(code.replaceAll(".", "\\.")),
    );
  });
});

describe("strictkit bin", () => {
  it("spawns the built bin and exits 0 on a valid file", () => {
    const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
    const result = spawnSync(
      process.execPath,
      [bin, "validate", fixture("valid", "object.json")],
      { encoding: "utf8", cwd: repoRoot },
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
  });
});
