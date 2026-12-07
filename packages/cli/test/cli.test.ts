import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../src/cli.js";
import { formatIssues } from "../src/format.js";
import { expandPattern } from "../src/glob.js";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const fixture = (...parts: string[]) =>
  path.join("conformance", "json", "fixtures", ...parts);

/** The CLI prints matched paths with `/` on every platform. */
const toPosix = (file: string) => file.split(path.sep).join("/");
const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Run pnpm; on Windows it is a .cmd shim, which needs a shell. */
function runPnpm(args: string[], cwd: string) {
  const isWindows = process.platform === "win32";
  return isWindows
    ? spawnSync(`pnpm ${args.map((arg) => `"${arg}"`).join(" ")}`, {
        cwd,
        encoding: "utf8",
        shell: true,
      })
    : spawnSync("pnpm", args, { cwd, encoding: "utf8" });
}

/**
 * List the entry names in a .tgz without the system `tar`: on Windows,
 * Git Bash's GNU tar reads `C:\\...` as a remote host name.
 */
async function listTarGz(file: string): Promise<string[]> {
  const data = gunzipSync(await fs.readFile(file));
  const names: string[] = [];
  const field = (start: number, length: number) =>
    data.toString("utf8", start, start + length).replace(/\0.*$/s, "");
  for (let offset = 0; offset + 512 <= data.length;) {
    const name = field(offset, 100);
    if (name === "") break;
    const prefix = field(offset + 345, 155);
    const size = Number.parseInt(field(offset + 124, 12).trim() || "0", 8);
    names.push(prefix ? `${prefix}/${name}` : name);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return names;
}

/** Windows needs Developer Mode or admin rights to create symlinks. */
async function canCreateSymlinks(): Promise<boolean> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "strictlykit-symlink-"));
  try {
    await fs.writeFile(path.join(dir, "target"), "");
    await fs.symlink(path.join(dir, "target"), path.join(dir, "link"));
    return true;
  } catch {
    return false;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
const symlinksSupported = await canCreateSymlinks();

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

describe("strictlykit validate exit codes", () => {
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
    expect(result.stdout).toMatch(/strictlykit validate/i);
  });
});

describe("strictlykit validate --format github", () => {
  it("prints a ::error annotation with line and column for a syntax error", async () => {
    const file = fixture("invalid", "leading-zero.json");
    const result = await invoke(["validate", "--format", "github", file]);
    expect(result.code).toBe(1);
    const output = result.stdout + result.stderr;
    expect(output).toMatch(
      new RegExp(
        `^::error file=${escapeRegExp(toPosix(file))},line=1,col=2::json\\.invalid-number Leading zeros are not allowed\\s*$`,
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
        `^::warning file=${escapeRegExp(toPosix(file))},line=1,col=2::json\\.unsafe-integer Integer is outside`,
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
        `^::error file=${escapeRegExp(toPosix(file))}::core\\.input-too-large Input exceeds maxInputSize \\(16 bytes\\)\\s*$`,
        "m",
      ),
    );
    expect(output).not.toMatch(/core\.input-too-large.*line=/);
  });
});

describe("strictlykit validate flags and globs", () => {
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

describe("strictlykit bin", () => {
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

describe("github format escaping", () => {
  it("escapes %, CR, and LF in message data so a newline cannot inject a command", () => {
    const output = formatIssues(
      "github",
      "ok.json",
      false,
      [
        {
          code: "json.example",
          message: "first\n::error file=injected.json::pwned\r100% done",
          severity: "error",
        },
      ],
      [],
    );
    expect(output).toBe(
      "::error file=ok.json::json.example first%0A::error file=injected.json::pwned%0D100%25 done\n",
    );
    expect([...output].filter((ch) => ch === "\n")).toHaveLength(1);
    expect(output).not.toMatch(/(^|\n)::error file=injected\.json::/m);
  });

  it("escapes %, comma, and colon in the file property", () => {
    const output = formatIssues(
      "github",
      "dir/100%done,x:y.json",
      false,
      [
        {
          code: "core.input-too-large",
          message: "Input exceeds maxInputSize (16 bytes)",
          severity: "error",
        },
      ],
      [],
    );
    expect(output).toBe(
      "::error file=dir/100%25done%2Cx%3Ay.json::core.input-too-large Input exceeds maxInputSize (16 bytes)\n",
    );
  });

  it("escapes a real % in the file name when validating via the CLI", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "strictlykit-escape-"));
    try {
      await fs.writeFile(path.join(tmp, "100%done.json"), "[01]");
      const result = await invoke(
        ["validate", "--format", "github", "100%done.json"],
        tmp,
      );
      expect(result.code).toBe(1);
      const output = result.stdout + result.stderr;
      expect(output).toMatch(
        /::error file=100%25done\.json,line=1,col=2::json\.invalid-number /,
      );
      expect(output).not.toMatch(/file=100%done\.json/);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("absolute globs", () => {
  it("matches an absolute glob against files and exits 0", async () => {
    const absGlob = path.join(repoRoot, fixture("valid", "*.json"));
    expect(path.isAbsolute(absGlob)).toBe(true);
    const result = await invoke(["validate", absGlob]);
    expect(result.code).toBe(0);
    expect(result.stderr).not.toMatch(/No files matched/);
  });

  it("expands an absolute glob to the files under that directory", async () => {
    const absGlob = path.join(repoRoot, fixture("valid", "*.json"));
    const expanded = await expandPattern(repoRoot, absGlob);
    expect(expanded.error).toBeUndefined();
    expect(
      expanded.files.some((file) => file.endsWith("valid/object.json")),
    ).toBe(true);
    expect(expanded.files.length).toBeGreaterThan(1);
  });
});

describe("symlinks and dotfiles", () => {
  let tmp = "";

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "strictlykit-glob-"));
    await fs.writeFile(path.join(tmp, "ok.json"), "{}");
    await fs.writeFile(path.join(tmp, ".hidden.json"), "{}");
    await fs.mkdir(path.join(tmp, "sub"));
    await fs.writeFile(path.join(tmp, "sub", "nested.json"), "{}");
    if (symlinksSupported) {
      await fs.symlink(path.join(tmp, "ok.json"), path.join(tmp, "link.json"));
      await fs.symlink(tmp, path.join(tmp, "sub", "loop"), "dir");
    }
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it.skipIf(!symlinksSupported)(
    "includes a symlink to a regular file in glob results",
    async () => {
      const expanded = await expandPattern(tmp, "*.json");
      expect(expanded.error).toBeUndefined();
      expect(expanded.files).toContain("link.json");
      expect(expanded.files).toContain("ok.json");
      const result = await invoke(["validate", "*.json"], tmp);
      expect(result.code).toBe(0);
    },
  );

  it.skipIf(!symlinksSupported)(
    "does not follow directory symlinks into a loop",
    async () => {
      const started = Date.now();
      const expanded = await expandPattern(tmp, "**/*.json");
      expect(Date.now() - started).toBeLessThan(2000);
      expect(expanded.error).toBeUndefined();
      expect(expanded.files).toContain("sub/nested.json");
      expect(
        expanded.files.every((file) => !file.split("/").includes("loop")),
      ).toBe(true);
    },
  );

  it("does not match a dotfile with *.json", async () => {
    const expanded = await expandPattern(tmp, "*.json");
    expect(expanded.files).not.toContain(".hidden.json");
    expect(expanded.files).toContain("ok.json");
  });

  it("matches a dotfile when the pattern segment starts with a dot", async () => {
    const expanded = await expandPattern(tmp, ".*.json");
    expect(expanded.error).toBeUndefined();
    expect(expanded.files).toEqual([".hidden.json"]);
    const literal = await expandPattern(tmp, ".hidden.json");
    expect(literal.files).toEqual([".hidden.json"]);
  });
});

// These tests spawn Node on 500 files; process start-up on Windows can
// take longer than Vitest's default 5 s timeout.
describe("CI performance behavior", { timeout: 30_000 }, () => {
  let tmp = "";

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "strictlykit-perf-"));
    for (let d = 0; d < 5; d++) {
      await fs.mkdir(path.join(tmp, `d${d}`));
      for (let f = 0; f < 100; f++) {
        const body = f === 7 ? "[1,]" : `{"id":${d * 100 + f}}`;
        await fs.writeFile(path.join(tmp, `d${d}`, `f${f}.json`), body);
      }
    }
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("batches stdout writes instead of one write per file", async () => {
    const chunks: string[] = [];
    const code = await runCli(["validate", "**/*.json"], {
      cwd: tmp,
      stdout: { write: (chunk: string) => chunks.push(chunk) },
      stderr: { write: () => undefined },
    });
    expect(code).toBe(1);
    const output = chunks.join("");
    expect(output.split("\n").filter((l) => l.startsWith("PASS"))).toHaveLength(
      495,
    );
    expect(output).toContain("FAIL  d3/f7.json\n");
    expect(chunks.length).toBeLessThanOrEqual(5);
  });

  it("sizes the output buffer in linear work, not by rescanning pending each file", async () => {
    const spy = vi.spyOn(Buffer, "byteLength");
    const chunks: string[] = [];
    try {
      const code = await runCli(["validate", "**/*.json"], {
        cwd: tmp,
        stdout: { write: (chunk: string) => chunks.push(chunk) },
        stderr: { write: () => undefined },
      });
      expect(code).toBe(1);
    } finally {
      const inspected = spy.mock.results
        .filter((result) => result.type === "return")
        .reduce((sum, result) => sum + (result.value as number), 0);
      spy.mockRestore();
      const outputBytes = Buffer.byteLength(chunks.join(""));
      // 500 files, well under OUTPUT_CHUNK_BYTES, so one flush. One scan per
      // appended chunk is ~outputBytes; rescanning the whole pending string
      // after every file is ~n/2 times that.
      expect(outputBytes).toBeGreaterThan(1000);
      expect(chunks.length).toBeLessThanOrEqual(2);
      expect(inspected).toBeLessThanOrEqual(outputBytes * 2);
    }
  });

  it("writes all stdout before IO errors on stderr, in file order", async () => {
    const log: string[] = [];
    const code = await runCli(["validate", "d0/*.json", "missing.json"], {
      cwd: tmp,
      stdout: { write: (chunk: string) => log.push(`out:${chunk}`) },
      stderr: { write: (chunk: string) => log.push(`err:${chunk}`) },
    });
    expect(code).toBe(2);
    expect(log.at(-1)).toBe("err:File not found: missing.json\n");
    expect(log.slice(0, -1).every((entry) => entry.startsWith("out:"))).toBe(
      true,
    );
    const files = log
      .slice(0, -1)
      .map((entry) => entry.slice(4))
      .join("")
      .split("\n")
      .filter((l) => /^(PASS|FAIL) {2}/.test(l))
      .map((l) => l.slice(6));
    expect(files).toEqual([...files].sort());
    expect(files).toHaveLength(100);
  });

  it("ships the bin as one self-contained bundle (no StrictlyKit module resolution at startup)", async () => {
    const bundle = fileURLToPath(
      new URL("../dist/strictlykit.bundle.js", import.meta.url),
    );
    const source = await fs.readFile(bundle, "utf8");
    const specifiers = [
      ...source.matchAll(/\b(?:import|from)\s*\(?\s*["']([^"']+)["']/g),
    ].map((match) => match[1]);
    expect(specifiers.every((s) => s?.startsWith("node:"))).toBe(true);
    const shim = await fs.readFile(
      fileURLToPath(new URL("../bin/strictlykit.js", import.meta.url)),
      "utf8",
    );
    expect(shim).toContain("../dist/strictlykit.bundle.js");
  });

  it("the bundled bin prints byte-identical output and exit codes to runCli", async () => {
    const bin = fileURLToPath(
      new URL("../bin/strictlykit.js", import.meta.url),
    );
    for (const args of [
      ["validate", "**/*.json"],
      ["validate", "--format", "github", "d1/*.json", "nope.json"],
      ["validate", "--no-strict", "--max-depth", "0", "d2/*.json"],
    ]) {
      const expected = await invoke(args, tmp);
      const actual = spawnSync(process.execPath, [bin, ...args], {
        cwd: tmp,
        encoding: "utf8",
      });
      expect(actual.status).toBe(expected.code);
      expect(actual.stdout).toBe(expected.stdout);
      expect(actual.stderr).toBe(expected.stderr);
    }
  });
});

describe("broken pipe on stdout", () => {
  let tmp = "";

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "strictlykit-epipe-"));
    await fs.writeFile(path.join(tmp, "ok.json"), "{}");
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("ignores a synchronous EPIPE from stdout.write and keeps the exit code", async () => {
    const error = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
    let writes = 0;
    const result = await runCli(["validate", "ok.json"], {
      cwd: tmp,
      stdout: {
        write() {
          writes += 1;
          throw error;
        },
      },
      stderr: { write: () => undefined },
    });
    expect(writes).toBeGreaterThan(0);
    expect(result).toBe(0);
  });

  it("the bundled bin ignores EPIPE on stdout and keeps its exit code", async () => {
    const bin = fileURLToPath(
      new URL("../bin/strictlykit.js", import.meta.url),
    );
    const child = spawn(process.execPath, [bin, "validate", "ok.json"], {
      cwd: tmp,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stderrChunks: Buffer[] = [];
    child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
    child.stdout.destroy();
    const status = await new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => resolve(code));
    });
    expect(Buffer.concat(stderrChunks).toString()).not.toMatch(/EPIPE/);
    expect(status).toBe(0);
  });
});

describe("packed tarball includes the bin bundle", () => {
  it("pnpm pack ships dist/strictlykit.bundle.js even when the bundle was missing", async () => {
    const pkg = fileURLToPath(new URL("..", import.meta.url));
    const bundle = path.join(pkg, "dist", "strictlykit.bundle.js");
    await fs.rm(bundle, { force: true });
    const dest = await fs.mkdtemp(path.join(os.tmpdir(), "strictlykit-pack-"));
    try {
      const packed = runPnpm(["pack", "--pack-destination", dest], pkg);
      expect(packed.status, packed.stderr).toBe(0);
      const tarball = (await fs.readdir(dest)).find((name) =>
        name.endsWith(".tgz"),
      );
      expect(tarball).toBeDefined();
      const files = await listTarGz(path.join(dest, tarball!));
      expect(files).toContain("package/bin/strictlykit.js");
      expect(files).toContain("package/dist/strictlykit.bundle.js");
    } finally {
      await fs.rm(dest, { recursive: true, force: true });
      if (!(await fs.stat(bundle).catch(() => undefined))) {
        runPnpm(["run", "build"], pkg);
      }
    }
  }, 60_000);
});
