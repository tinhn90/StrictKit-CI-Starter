/**
 * TOML 1.0.0 lexical pass, run only on text that the TOML 1.1.0 parser
 * already accepted. It tracks strings, comments, table headers, arrays,
 * and inline tables to find what 1.1.0 added and 1.0.0 rejects, plus
 * calendar-invalid dates. It is not a parser: structure is trusted.
 */

export interface LexicalFinding {
  kind: "unsupported-syntax" | "invalid-date" | "int64-overflow";
  message: string;
  offset: number;
  section: string;
}

interface Frame {
  kind: "root" | "array" | "table";
  /** For root and inline tables: true between "=" and the end of the value. */
  value: boolean;
  /** Last significant character inside an inline table, and its offset. */
  last: string;
  lastAt: number;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[Tt ](\d{2}):(\d{2})(:\d{2})?/;
const TIME = /^(\d{2}):(\d{2})(:\d{2})?/;
const TOKEN_CHAR = /[0-9A-Za-z_+\-.:]/;

export function findToml11Syntax(text: string): LexicalFinding | undefined {
  const stack: Frame[] = [{ kind: "root", value: false, last: "", lastAt: 0 }];
  let lineStart = true;
  let i = 0;
  const top = () => stack[stack.length - 1] as Frame;
  const inValue = () => top().kind === "array" || top().value;

  while (i < text.length) {
    const ch = text[i] as string;
    if (ch === "\n") {
      const frame = top();
      if (frame.kind === "table") {
        return unsupported(
          "Newlines inside inline tables require TOML 1.1",
          i,
          "Inline Table",
        );
      }
      if (frame.kind === "root") frame.value = false;
      lineStart = true;
      i++;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      i++;
      continue;
    }
    if (ch === "#") {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
      continue;
    }
    const atLineStart = lineStart;
    lineStart = false;
    if (top().kind === "table" && ch !== "}") {
      top().last = ch;
      top().lastAt = i;
    }

    if (ch === '"' || ch === "'") {
      const result = skipString(text, i);
      if (typeof result !== "number") return result;
      i = result;
      continue;
    }
    if (ch === "[" && stack.length === 1 && !inValue() && atLineStart) {
      const result = skipHeader(text, i);
      if (typeof result !== "number") return result;
      i = result;
      continue;
    }
    if (ch === "[") {
      stack.push({ kind: "array", value: true, last: "", lastAt: i });
      i++;
      continue;
    }
    if (ch === "{") {
      stack.push({ kind: "table", value: false, last: "{", lastAt: i });
      i++;
      continue;
    }
    if (ch === "]" || ch === "}") {
      const frame = stack.pop() as Frame;
      if (frame.kind === "table" && frame.last === ",") {
        return unsupported(
          "Trailing commas in inline tables require TOML 1.1",
          frame.lastAt,
          "Inline Table",
        );
      }
      // Re-read the closing character as part of the parent frame.
      if (top().kind === "table") {
        top().last = ch;
        top().lastAt = i;
      }
      i++;
      continue;
    }
    if (ch === "=") {
      top().value = true;
      i++;
      continue;
    }
    if (ch === ",") {
      if (top().kind === "table") {
        top().value = false;
        top().last = ",";
        top().lastAt = i;
      }
      i++;
      continue;
    }
    // Bare token: a key, or a value such as a number, boolean, or date-time.
    const start = i;
    while (i < text.length) {
      const c = text[i] as string;
      if (TOKEN_CHAR.test(c)) i++;
      else if (
        c === " " &&
        /^\d{4}-\d{2}-\d{2}$/.test(text.slice(start, i)) &&
        /\d/.test(text[i + 1] ?? "")
      )
        i++;
      else break;
    }
    if (i === start) i++;
    else if (inValue() && /[\d+-]/.test(text[start] as string)) {
      const token = text.slice(start, i);
      if (int64Overflow(token) !== undefined)
        return {
          kind: "int64-overflow",
          message: "Integer is outside the 64-bit signed range",
          offset: start,
          section: "Integer",
        };
      const finding = checkDateTime(token, start);
      if (finding) return finding;
    }
  }
  return undefined;
}

function checkDateTime(
  token: string,
  offset: number,
): LexicalFinding | undefined {
  const date = DATE.exec(token);
  if (date) {
    const year = Number(date[1]);
    const month = Number(date[2]);
    const day = Number(date[3]);
    if (month >= 1 && month <= 12 && day > daysInMonth(year, month)) {
      return {
        kind: "invalid-date",
        message: `${token.slice(0, 10)} is not a calendar date`,
        offset,
        section: "Local Date",
      };
    }
  }
  const time = DATE_TIME.exec(token) ?? (date ? null : TIME.exec(token));
  if (time && time[3] === undefined) {
    return unsupported(
      "Times without seconds require TOML 1.1",
      offset,
      !date
        ? "Local Time"
        : /(?:[Zz]|[+-]\d{2}:\d{2})$/.test(token)
          ? "Offset Date-Time"
          : "Local Date-Time",
    );
  }
  return undefined;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Returns the offset after the string, or a finding for a 1.1-only escape. */
function skipString(text: string, start: number): number | LexicalFinding {
  const quote = text[start] as string;
  const multiline = text.startsWith(quote.repeat(3), start);
  const delimiter = multiline ? quote.repeat(3) : quote;
  let i = start + delimiter.length;
  while (i < text.length) {
    const ch = text[i] as string;
    if (quote === '"' && ch === "\\") {
      const next = text[i + 1];
      if (next === "x" || next === "e") {
        return unsupported(
          `The \\${next} escape requires TOML 1.1`,
          i,
          "String",
        );
      }
      i += 2;
      continue;
    }
    if (text.startsWith(delimiter, i)) {
      i += delimiter.length;
      // Up to two quotes may directly precede the closing delimiter.
      if (multiline) {
        let extra = 0;
        while (extra < 2 && text[i] === quote) {
          i++;
          extra++;
        }
      }
      return i;
    }
    i++;
  }
  return i;
}

/**
 * Skips a [table] or [[array]] header, including quoted keys; returns a
 * finding for a 1.1-only escape inside a quoted key.
 */
function skipHeader(text: string, start: number): number | LexicalFinding {
  let i = start;
  while (i < text.length && text[i] !== "\n") {
    const ch = text[i] as string;
    if (ch === '"' || ch === "'") {
      const end = skipString(text, i);
      if (typeof end !== "number") return end;
      i = end;
      continue;
    }
    if (ch === "#") break;
    i++;
  }
  return i;
}

function unsupported(
  message: string,
  offset: number,
  section: string,
): LexicalFinding {
  return { kind: "unsupported-syntax", message, offset, section };
}

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
const INTEGER =
  /^(?:[+-]?(?:0|[1-9](?:_?\d)*)|0x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*|0o[0-7](?:_?[0-7])*|0b[01](?:_?[01])*)$/;

/** Value of an integer literal token outside int64, else undefined. */
export function int64Overflow(token: string): bigint | undefined {
  if (!INTEGER.test(token)) return undefined;
  const digits = token.replace(/_/g, "");
  const negative = digits.startsWith("-");
  const magnitude = BigInt(digits.replace(/^[+-]/, ""));
  const value = negative ? -magnitude : magnitude;
  return value < INT64_MIN || value > INT64_MAX ? value : undefined;
}
