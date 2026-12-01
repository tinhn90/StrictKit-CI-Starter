import fs from "node:fs";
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
 * Returns matched paths in posix form, relative to `cwd` when possible,
 * sorted uniquely.
 */
export async function expandPattern(
  cwd: string,
  pattern: string,
): Promise<{ files: string[]; error?: string }> {
  const posix = toPosix(pattern);
  if (!isGlob(posix)) {
    const abs = path.resolve(cwd, pattern);
    try {
      const stat = fs.statSync(abs);
      if (stat.isFile()) {
        return { files: [relativePosix(cwd, abs)] };
      }
      if (stat.isDirectory()) {
        const files = matchGlob(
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

  const files = matchGlob(cwd, posix);
  if (files.length === 0) {
    return { files: [], error: `No files matched: ${pattern}` };
  }
  return { files };
}

function relativePosix(cwd: string, abs: string): string {
  const rel = toPosix(path.relative(cwd, abs));
  if (rel === "") return path.posix.basename(toPosix(abs));
  // Keep paths outside cwd (or with a drive-relative `..`) as absolute posix.
  if (rel.startsWith("../") || rel === "..") return toPosix(abs);
  return rel;
}

function matchGlob(cwd: string, pattern: string): string[] {
  const absolute = path.isAbsolute(pattern);
  const regex = globToRegExp(pattern);
  const prefix = literalPrefix(pattern);
  const start = prefix ? path.resolve(cwd, prefix) : cwd;
  const includeDot = allowsDotEntries(pattern);
  const files: string[] = [];
  for (const abs of walkFiles(start, includeDot)) {
    const rel = relativePosix(cwd, abs);
    if (regex.test(absolute ? toPosix(abs) : rel)) files.push(rel);
  }
  files.sort();
  return files;
}

/** True when any path segment in the pattern starts with `.` (e.g. `.*.json`). */
function allowsDotEntries(pattern: string): boolean {
  return toPosix(pattern)
    .split("/")
    .some((part) => part.startsWith("."));
}

/**
 * Longest leading path of segments with no glob characters.
 * Keeps a leading `/` so absolute patterns resolve from the filesystem root.
 */
function literalPrefix(pattern: string): string {
  const parts = toPosix(pattern).split("/");
  const literal: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (/[*?]/.test(part ?? "")) break;
    if (part === "" && index > 0) break;
    literal.push(part ?? "");
  }
  return literal.join("/");
}

/**
 * Walk files under `dir`. File symlinks are included (via stat). Directory
 * symlinks are not followed, so a link back to a parent cannot loop.
 * Names starting with `.` are skipped unless the pattern asked for them.
 * Synchronous: a CLI walk has nothing to overlap with, and sync fs calls
 * avoid a threadpool round trip per directory and per symlink.
 */
function* walkFiles(dir: string, includeDot: boolean): Generator<string> {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!includeDot && entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      let target;
      try {
        target = fs.statSync(full);
      } catch {
        continue;
      }
      if (target.isFile()) yield full;
      continue;
    }
    if (entry.isDirectory()) yield* walkFiles(full, includeDot);
    else if (entry.isFile()) yield full;
  }
}

/** Convert a posix glob (`*`, `?`, `**`) to a RegExp matching whole paths. */
export function globToRegExp(pattern: string): RegExp {
  const source = toPosix(pattern);
  let out = "^";
  let atSegmentStart = true;
  for (let i = 0; i < source.length;) {
    if (source.startsWith("**/", i)) {
      // `**` does not cross a dotted segment unless the caller walks it.
      out += "(?:(?:(?!\\.)[^/]+)/)*";
      i += 3;
      atSegmentStart = true;
      continue;
    }
    if (source.startsWith("**", i) && i + 2 === source.length) {
      out += ".*";
      i += 2;
      atSegmentStart = false;
      continue;
    }
    const char = source[i] ?? "";
    if (char === "*") {
      out += atSegmentStart ? "(?:(?!\\.)[^/]*)" : "[^/]*";
      atSegmentStart = false;
      i += 1;
      continue;
    }
    if (char === "?") {
      out += atSegmentStart ? "(?:(?!\\.)[^/])" : "[^/]";
      atSegmentStart = false;
      i += 1;
      continue;
    }
    if (char === "/") {
      out += "/";
      atSegmentStart = true;
      i += 1;
      continue;
    }
    if (/[\\^$+?.()|[\]{}]/.test(char)) out += `\\${char}`;
    else out += char;
    atSegmentStart = false;
    i += 1;
  }
  return new RegExp(`${out}$`);
}
