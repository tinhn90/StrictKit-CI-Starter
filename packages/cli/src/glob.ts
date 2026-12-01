import fs from "node:fs/promises";
import path from "node:path";

/** True when the pattern uses `*`, `?`, or `**`. */
export function isGlob(pattern: string): boolean {
  return /[*?]/.test(toPosix(pattern));
}

export function toPosix(filePath: string): string {
  return filePath.replaceAll("\\", "/");
}

/**
 * Expand a file path, directory, or glob relative to `cwd`.
 * Returns matched paths in posix form, relative to `cwd`, sorted uniquely.
 */
export async function expandPattern(
  cwd: string,
  pattern: string,
): Promise<{ files: string[]; error?: string }> {
  const posix = toPosix(pattern);
  if (!isGlob(posix)) {
    const abs = path.resolve(cwd, pattern);
    try {
      const stat = await fs.stat(abs);
      if (stat.isFile()) {
        return { files: [relativePosix(cwd, abs)] };
      }
      if (stat.isDirectory()) {
        const files = await matchGlob(
          cwd,
          `${relativePosix(cwd, abs) || "."}/**/*.json`,
        );
        if (files.length === 0) {
          return {
            files: [],
            error: `No JSON files in directory: ${pattern}`,
          };
        }
        return { files };
      }
    } catch {
      return { files: [], error: `File not found: ${pattern}` };
    }
    return { files: [], error: `Not a file or directory: ${pattern}` };
  }

  const files = await matchGlob(cwd, posix);
  if (files.length === 0) {
    return { files: [], error: `No files matched: ${pattern}` };
  }
  return { files };
}

function relativePosix(cwd: string, abs: string): string {
  const rel = toPosix(path.relative(cwd, abs));
  return rel === "" ? path.posix.basename(toPosix(abs)) : rel;
}

async function matchGlob(cwd: string, pattern: string): Promise<string[]> {
  const regex = globToRegExp(pattern);
  const prefix = literalPrefix(pattern);
  const start = prefix ? path.resolve(cwd, prefix) : cwd;
  const files: string[] = [];
  for await (const abs of walkFiles(start)) {
    const rel = relativePosix(cwd, abs);
    if (regex.test(rel)) files.push(rel);
  }
  files.sort();
  return files;
}

/** Longest leading path of segments with no glob characters. */
function literalPrefix(pattern: string): string {
  const parts = toPosix(pattern).split("/");
  const literal: string[] = [];
  for (const part of parts) {
    if (part === "" || /[*?]/.test(part)) break;
    literal.push(part);
  }
  return literal.join("/");
}

async function* walkFiles(dir: string): AsyncGenerator<string> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walkFiles(full);
    else if (entry.isFile()) yield full;
  }
}

/** Convert a posix glob (`*`, `?`, `**`) to a RegExp matching whole paths. */
export function globToRegExp(pattern: string): RegExp {
  const source = toPosix(pattern);
  let out = "^";
  for (let i = 0; i < source.length;) {
    if (source.startsWith("**/", i)) {
      out += "(?:.*/)?";
      i += 3;
      continue;
    }
    if (source.startsWith("**", i) && i + 2 === source.length) {
      out += ".*";
      i += 2;
      continue;
    }
    const char = source[i] ?? "";
    if (char === "*") out += "[^/]*";
    else if (char === "?") out += "[^/]";
    else if (/[\\^$+?.()|[\]{}]/.test(char)) out += `\\${char}`;
    else out += char;
    i += 1;
  }
  return new RegExp(`${out}$`);
}
