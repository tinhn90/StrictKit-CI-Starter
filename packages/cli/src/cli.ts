import fs from "node:fs";
import path from "node:path";
import { jsonValidator } from "@strictly-validator-kit/validator-json";
import { formatIssues, type OutputFormat } from "./format.js";
import { expandPattern } from "./glob.js";

export interface CliIo {
  stdout: { write(chunk: string): unknown };
  stderr: { write(chunk: string): unknown };
  cwd: string;
}

const USAGE = `Usage: strictlykit validate [--max-depth N] [--max-input-size SIZE]
                          [--strict|--no-strict] [--format text|github]
                          <globs...>

Exit codes: 0 all files valid, 1 some files invalid, 2 usage or IO error.
`;

/** Flush stdout when the pending buffer reaches this many UTF-8 bytes. */
const OUTPUT_CHUNK_BYTES = 256 * 1024;

function isBrokenPipe(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === "EPIPE"
  );
}

/** Write stdout, swallowing EPIPE so `| head` does not dump a stack or change the exit code. */
function writeStdout(stdout: CliIo["stdout"], chunk: string): void {
  try {
    stdout.write(chunk);
  } catch (error) {
    if (isBrokenPipe(error)) return;
    throw error;
  }
}

const epipeGuarded = new WeakSet<object>();

function ignoreBrokenPipe(stdout: CliIo["stdout"]): void {
  const stream = stdout as CliIo["stdout"] & {
    on?(event: "error", listener: (error: unknown) => void): unknown;
  };
  if (epipeGuarded.has(stream) || typeof stream.on !== "function") return;
  epipeGuarded.add(stream);
  stream.on("error", (error: unknown) => {
    if (isBrokenPipe(error)) return;
    throw error;
  });
}

interface ParsedArgs {
  help: boolean;
  error?: string;
  maxDepth?: number;
  maxInputSize?: number;
  strict?: boolean;
  format: OutputFormat;
  patterns: string[];
}

/**
 * CLI entry used by the `strictlykit` bin and by tests.
 * Exit 0 when every file is valid, 1 when any file is invalid,
 * 2 on usage or IO errors.
 */
export async function runCli(
  args: string[] = [],
  io: Partial<CliIo> = {},
): Promise<number> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const cwd = io.cwd ?? process.cwd();
  ignoreBrokenPipe(stdout);

  const parsed = parseArgs(args);
  if (parsed.help) {
    stdout.write(USAGE);
    return 0;
  }
  if (parsed.error !== undefined) {
    stderr.write(`${parsed.error}\n${USAGE}`);
    return 2;
  }

  const files: string[] = [];
  const seen = new Set<string>();
  const ioErrors: string[] = [];
  for (const pattern of parsed.patterns) {
    const expanded = await expandPattern(cwd, pattern);
    if (expanded.error !== undefined) ioErrors.push(expanded.error);
    for (const file of expanded.files) {
      if (seen.has(file)) continue;
      seen.add(file);
      files.push(file);
    }
  }

  const options: {
    strict?: boolean;
    maxDepth?: number;
    maxInputSize?: number;
  } = {};
  if (parsed.strict !== undefined) options.strict = parsed.strict;
  if (parsed.maxDepth !== undefined) options.maxDepth = parsed.maxDepth;
  if (parsed.maxInputSize !== undefined) {
    options.maxInputSize = parsed.maxInputSize;
  }

  // Output is buffered and flushed in large chunks: one write per file costs
  // a syscall each on CI pipes. Reads are synchronous: for many small files a
  // sync read is ~15x faster than awaiting fs/promises (no threadpool hops).
  let invalid = false;
  let pending = "";
  let pendingBytes = 0;
  for (const file of files) {
    const abs = path.resolve(cwd, file);
    let bytes: Uint8Array;
    try {
      bytes = fs.readFileSync(abs);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ioErrors.push(`Cannot read ${file}: ${message}`);
      continue;
    }
    const result = await jsonValidator.validate(bytes, options);
    if (!result.valid) invalid = true;
    const text = formatIssues(
      parsed.format,
      file,
      result.valid,
      result.errors,
      result.warnings,
    );
    pending += text;
    pendingBytes += Buffer.byteLength(text);
    if (pendingBytes >= OUTPUT_CHUNK_BYTES) {
      writeStdout(stdout, pending);
      pending = "";
      pendingBytes = 0;
    }
  }
  if (pending !== "") writeStdout(stdout, pending);

  if (ioErrors.length > 0) {
    for (const error of ioErrors) stderr.write(`${error}\n`);
    return 2;
  }
  return invalid ? 1 : 0;
}

function parseArgs(args: string[]): ParsedArgs {
  const parsed: ParsedArgs = { help: false, format: "text", patterns: [] };
  let command: string | undefined;
  let i = 0;
  while (i < args.length) {
    const arg = args[i] ?? "";
    if (arg === "--help" || arg === "-h") {
      parsed.help = true;
      return parsed;
    }
    if (arg === "--strict") {
      if (parsed.strict === false) {
        return fail(parsed, "Cannot use both --strict and --no-strict");
      }
      parsed.strict = true;
      i += 1;
      continue;
    }
    if (arg === "--no-strict") {
      if (parsed.strict === true) {
        return fail(parsed, "Cannot use both --strict and --no-strict");
      }
      parsed.strict = false;
      i += 1;
      continue;
    }
    if (arg === "--format") {
      const value = args[i + 1];
      if (value === undefined)
        return fail(parsed, "Missing value for --format");
      if (value !== "text" && value !== "github") {
        return fail(parsed, `Invalid --format value: ${value}`);
      }
      parsed.format = value;
      i += 2;
      continue;
    }
    if (arg === "--max-depth") {
      const value = args[i + 1];
      if (value === undefined) {
        return fail(parsed, "Missing value for --max-depth");
      }
      const parsedValue = parseNonNegInt(value, "--max-depth");
      if (typeof parsedValue === "string") return fail(parsed, parsedValue);
      parsed.maxDepth = parsedValue;
      i += 2;
      continue;
    }
    if (arg === "--max-input-size") {
      const value = args[i + 1];
      if (value === undefined) {
        return fail(parsed, "Missing value for --max-input-size");
      }
      const parsedValue = parseNonNegInt(value, "--max-input-size");
      if (typeof parsedValue === "string") return fail(parsed, parsedValue);
      parsed.maxInputSize = parsedValue;
      i += 2;
      continue;
    }
    if (arg.startsWith("-")) {
      return fail(parsed, `Unknown flag: ${arg}`);
    }
    if (command === undefined) {
      command = arg;
      if (command !== "validate") {
        return fail(parsed, `Unknown command: ${arg}`);
      }
      i += 1;
      continue;
    }
    parsed.patterns.push(arg);
    i += 1;
  }

  if (command === undefined) {
    return fail(
      parsed,
      "Missing command. Expected: strictlykit validate <globs...>",
    );
  }
  if (parsed.patterns.length === 0) {
    return fail(parsed, "Missing files or globs to validate");
  }
  return parsed;
}

function fail(parsed: ParsedArgs, error: string): ParsedArgs {
  return { ...parsed, error };
}

function parseNonNegInt(raw: string, name: string): number | string {
  if (!/^(0|[1-9]\d*)$/.test(raw)) {
    return `${name} must be a non-negative integer`;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    return `${name} must be a non-negative integer`;
  }
  return value;
}
