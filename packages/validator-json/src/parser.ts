import {
  tooManyIssues,
  type ValidationIssue,
} from "@strictly-validator-kit/core";

export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** Stable issue codes emitted by the JSON validator. */
export const JSON_ISSUE_CODES = {
  invalidEncoding: "json.invalid-encoding",
  bom: "json.bom",
  unexpectedEnd: "json.unexpected-end",
  unexpectedCharacter: "json.unexpected-character",
  invalidLiteral: "json.invalid-literal",
  invalidNumber: "json.invalid-number",
  unterminatedString: "json.unterminated-string",
  controlCharacter: "json.control-character",
  invalidEscape: "json.invalid-escape",
  loneSurrogate: "json.lone-surrogate",
  duplicateKey: "json.duplicate-key",
  trailingContent: "json.trailing-content",
  maxDepthExceeded: "json.max-depth-exceeded",
  numberOverflow: "json.number-overflow",
  numberUnderflow: "json.number-underflow",
  unsafeInteger: "json.unsafe-integer",
} as const;

type IssueCode = (typeof JSON_ISSUE_CODES)[keyof typeof JSON_ISSUE_CODES];

export const STANDARD_ID = "rfc8259";

export interface ParseSettings {
  strict: boolean;
  maxDepth: number;
  maxIssues: number;
  checkpoint(): void;
}

/**
 * `token` is the container's index or member name in its parent (undefined
 * for the root). `pointer` is the container's own JSON Pointer, built from
 * the tokens only when an issue is reported and then cached on the frame,
 * so valid input does no pointer string work at all.
 */
type Token = string | number | undefined;
type Frame =
  | { kind: "array"; token: Token; pointer?: string; value: JsonValue[] }
  | {
      kind: "object";
      token: Token;
      pointer?: string;
      value: { [key: string]: JsonValue };
      key: string;
      keys: Set<string>;
    };

class Fatal {
  constructor(readonly issue: ValidationIssue) {}
}

const CHECKPOINT_INTERVAL = 1024;

/**
 * Strict RFC 8259 parser over already-decoded text. Iterative, so nesting is
 * bounded by `maxDepth` rather than the call stack. Stops at the first syntax
 * error; non-fatal findings (duplicate keys, lone surrogates, number range)
 * are collected and parsing continues. After `maxIssues` issues, a
 * `core.too-many-issues` warning is added and further issues are not
 * collected, but parsing continues so validity and data stay correct.
 */
export function parseJson(
  text: string,
  settings: ParseSettings,
): { issues: ValidationIssue[]; data?: JsonValue } {
  return new Parser(text, settings).run();
}

class Parser {
  readonly #text: string;
  readonly #settings: ParseSettings;
  readonly #issues: ValidationIssue[] = [];
  readonly #stack: Frame[] = [];
  #pos = 0;
  #steps = 0;
  #capped = false;
  #lineStarts: number[] | undefined;

  constructor(text: string, settings: ParseSettings) {
    this.#text = text;
    this.#settings = settings;
  }

  run(): { issues: ValidationIssue[]; data?: JsonValue } {
    try {
      if (this.#code() === 0xfeff) {
        // RFC 8259 §8.1: a BOM MUST NOT be added; parsers MAY ignore one.
        this.#report(
          JSON_ISSUE_CODES.bom,
          "8.1",
          "Input starts with a byte order mark (U+FEFF)",
          this.#settings.strict ? "error" : "warning",
        );
        this.#pos = 1;
      }
      const data = this.#parse();
      return { issues: this.#issues, data };
    } catch (error) {
      if (!(error instanceof Fatal)) throw error;
      this.#issues.push(error.issue);
      return { issues: this.#issues };
    }
  }

  #parse(): JsonValue {
    const stack = this.#stack;
    for (;;) {
      // Expecting a value.
      this.#tick();
      this.#ws();
      let value: JsonValue;
      const c = this.#code();
      if (c === 0x5b /* [ */) {
        this.#enter();
        this.#ws();
        if (this.#code() === 0x5d /* ] */) {
          this.#pos++;
          value = [];
        } else {
          stack.push({ kind: "array", token: this.#token(), value: [] });
          continue;
        }
      } else if (c === 0x7b /* { */) {
        this.#enter();
        this.#ws();
        if (this.#code() === 0x7d /* } */) {
          this.#pos++;
          value = {};
        } else {
          const frame: Frame = {
            kind: "object",
            token: this.#token(),
            value: {},
            key: "",
            keys: new Set(),
          };
          stack.push(frame);
          this.#key(frame);
          continue;
        }
      } else {
        value = this.#scalar();
      }

      // A value is complete: attach it to its parent and close containers.
      for (;;) {
        const top = stack.at(-1);
        if (top === undefined) {
          this.#ws();
          if (this.#pos < this.#text.length) {
            this.#fail(
              JSON_ISSUE_CODES.trailingContent,
              "2",
              "Unexpected content after the JSON text",
            );
          }
          return value;
        }
        if (top.kind === "array") {
          top.value.push(value);
        } else if (top.key in top.value) {
          // Inherited or duplicate name ("__proto__", "constructor", a
          // prototype setter): defineProperty keeps it an own data property
          // with no prototype change and no setter call.
          Object.defineProperty(top.value, top.key, {
            value,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        } else {
          // Fast path: a fresh name with nothing inherited is a plain data
          // property, same descriptor as defineProperty above.
          top.value[top.key] = value;
        }
        this.#ws();
        const next = this.#code();
        const close = top.kind === "array" ? 0x5d : 0x7d;
        if (next === 0x2c /* , */) {
          this.#pos++;
          if (top.kind === "object") {
            this.#ws();
            this.#key(top);
          }
          break;
        }
        if (next === close) {
          this.#pos++;
          stack.pop();
          value = top.value;
          continue;
        }
        this.#unexpected(
          top.kind === "array"
            ? "Expected ',' or ']' in array"
            : "Expected ',' or '}' in object",
          top.kind === "array" ? "5" : "4",
        );
      }
    }
  }

  #enter(): void {
    if (this.#stack.length + 1 > this.#settings.maxDepth) {
      this.#fail(
        JSON_ISSUE_CODES.maxDepthExceeded,
        "9",
        `Nesting depth exceeds maxDepth (${this.#settings.maxDepth})`,
      );
    }
    this.#pos++;
  }

  #key(frame: Extract<Frame, { kind: "object" }>): void {
    if (this.#code() !== 0x22 /* " */) {
      this.#unexpected("Expected a string object member name", "4");
    }
    const at = this.#pos;
    const key = this.#string();
    frame.key = key;
    if (frame.keys.has(key)) {
      // RFC 8259 §4: names SHOULD be unique; behavior with duplicates is unpredictable.
      this.#report(
        JSON_ISSUE_CODES.duplicateKey,
        "4",
        "Duplicate object member name",
        this.#settings.strict ? "error" : "warning",
        at,
      );
    } else {
      frame.keys.add(key);
    }
    this.#ws();
    if (this.#code() !== 0x3a /* : */)
      this.#unexpected("Expected ':' after member name", "4");
    this.#pos++;
  }

  #scalar(): JsonValue {
    const c = this.#code();
    if (c === 0x22) return this.#string();
    if (c === 0x2d || (c >= 0x30 && c <= 0x39)) return this.#number();
    if (this.#literal("true")) return true;
    if (this.#literal("false")) return false;
    if (this.#literal("null")) return null;
    if (c >= 0x61 && c <= 0x7a) {
      this.#fail(
        JSON_ISSUE_CODES.invalidLiteral,
        "3",
        "Invalid literal; expected true, false, or null",
      );
    }
    return this.#unexpected("Expected a JSON value", "3");
  }

  #literal(word: string): boolean {
    if (!this.#text.startsWith(word, this.#pos)) return false;
    this.#pos += word.length;
    return true;
  }

  #number(): number {
    const text = this.#text;
    const start = this.#pos;
    let integer = true;
    if (this.#code() === 0x2d) this.#pos++;
    if (this.#code() === 0x30) {
      this.#pos++;
      if (isDigit(this.#code())) {
        this.#fail(
          JSON_ISSUE_CODES.invalidNumber,
          "6",
          "Leading zeros are not allowed",
          start,
        );
      }
    } else if (isDigit(this.#code())) {
      this.#digits();
    } else {
      this.#fail(
        JSON_ISSUE_CODES.invalidNumber,
        "6",
        "Expected a digit",
        start,
      );
    }
    if (this.#code() === 0x2e /* . */) {
      integer = false;
      this.#pos++;
      if (!isDigit(this.#code())) {
        this.#fail(
          JSON_ISSUE_CODES.invalidNumber,
          "6",
          "Expected a digit after the decimal point",
          start,
        );
      }
      this.#digits();
    }
    const e = this.#code();
    if (e === 0x65 || e === 0x45) {
      integer = false;
      this.#pos++;
      const sign = this.#code();
      if (sign === 0x2b || sign === 0x2d) this.#pos++;
      if (!isDigit(this.#code())) {
        this.#fail(
          JSON_ISSUE_CODES.invalidNumber,
          "6",
          "Expected a digit in the exponent",
          start,
        );
      }
      this.#digits();
    }
    const literal = text.slice(start, this.#pos);
    const value = Number(literal);
    if (!Number.isFinite(value)) {
      this.#report(
        JSON_ISSUE_CODES.numberOverflow,
        "6",
        "Number is outside the IEEE 754 double range",
        this.#settings.strict ? "error" : "warning",
        start,
      );
    } else if (value === 0 && /[1-9]/.test(literal.split(/[eE]/)[0] ?? "")) {
      this.#report(
        JSON_ISSUE_CODES.numberUnderflow,
        "6",
        "Non-zero number underflows to zero in IEEE 754 double",
        "warning",
        start,
      );
    } else if (integer && !Number.isSafeInteger(value)) {
      this.#report(
        JSON_ISSUE_CODES.unsafeInteger,
        "6",
        "Integer is outside [-(2**53)+1, (2**53)-1] and may lose precision",
        "warning",
        start,
      );
    }
    return value;
  }

  #digits(): void {
    while (isDigit(this.#code())) this.#pos++;
  }

  #string(): string {
    const text = this.#text;
    const start = this.#pos;
    this.#pos++; // opening quote
    let out = "";
    let runStart = this.#pos;
    for (;;) {
      const c = this.#code();
      if (Number.isNaN(c)) {
        this.#fail(
          JSON_ISSUE_CODES.unterminatedString,
          "7",
          "Unterminated string",
          start,
        );
      }
      if (c === 0x22) {
        out += text.slice(runStart, this.#pos);
        this.#pos++;
        return out;
      }
      if (c < 0x20) {
        this.#fail(
          JSON_ISSUE_CODES.controlCharacter,
          "7",
          "Unescaped control character in string",
        );
      }
      if (c >= 0xd800 && c <= 0xdfff) {
        // Raw surrogate code units only occur in string input that is not well-formed UTF-16.
        if (c <= 0xdbff && isLow(text.charCodeAt(this.#pos + 1))) {
          this.#pos += 2;
          continue;
        }
        this.#fail(
          JSON_ISSUE_CODES.invalidEncoding,
          "8.1",
          "Unpaired surrogate code unit in input text",
        );
      }
      if (c !== 0x5c /* \ */) {
        this.#pos++;
        continue;
      }
      out += text.slice(runStart, this.#pos);
      out += this.#escape();
      runStart = this.#pos;
    }
  }

  #escape(): string {
    const at = this.#pos;
    const c = this.#text.charCodeAt(at + 1);
    this.#pos += 2;
    switch (c) {
      case 0x22:
        return '"';
      case 0x5c:
        return "\\";
      case 0x2f:
        return "/";
      case 0x62:
        return "\b";
      case 0x66:
        return "\f";
      case 0x6e:
        return "\n";
      case 0x72:
        return "\r";
      case 0x74:
        return "\t";
      case 0x75: {
        const unit = this.#hex4(at);
        if (
          unit >= 0xd800 &&
          unit <= 0xdbff &&
          this.#text.startsWith("\\u", this.#pos)
        ) {
          const save = this.#pos;
          const low = this.#hex4(this.#pos);
          if (isLow(low)) return String.fromCharCode(unit, low);
          this.#pos = save;
        }
        if (unit >= 0xd800 && unit <= 0xdfff) {
          // RFC 8259 §8.2: unpaired surrogates are grammatical but non-interoperable.
          this.#report(
            JSON_ISSUE_CODES.loneSurrogate,
            "8.2",
            "Escape sequence encodes an unpaired surrogate",
            this.#settings.strict ? "error" : "warning",
            at,
          );
        }
        return String.fromCharCode(unit);
      }
      default:
        if (Number.isNaN(c)) {
          this.#fail(
            JSON_ISSUE_CODES.unterminatedString,
            "7",
            "Unterminated string",
            at,
          );
        }
        return this.#fail(
          JSON_ISSUE_CODES.invalidEscape,
          "7",
          "Invalid escape sequence",
          at,
        );
    }
  }

  /** Reads 4 hex digits after `\u` at `at`; advances past them. */
  #hex4(at: number): number {
    const digits = this.#text.slice(at + 2, at + 6);
    if (!/^[0-9a-fA-F]{4}$/.test(digits)) {
      this.#fail(
        JSON_ISSUE_CODES.invalidEscape,
        "7",
        "\\u must be followed by 4 hex digits",
        at,
      );
    }
    this.#pos = at + 6;
    return parseInt(digits, 16);
  }

  #ws(): void {
    for (;;) {
      const c = this.#code();
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) this.#pos++;
      else return;
    }
  }

  #code(): number {
    return this.#text.charCodeAt(this.#pos);
  }

  #tick(): void {
    if (++this.#steps % CHECKPOINT_INTERVAL === 0) this.#settings.checkpoint();
  }

  #unexpected(message: string, section: string): never {
    const c = this.#code();
    if (Number.isNaN(c)) {
      this.#fail(
        JSON_ISSUE_CODES.unexpectedEnd,
        section,
        `Unexpected end of input. ${message}`,
      );
    }
    const shown =
      c >= 0x20 && c < 0x7f
        ? `'${String.fromCharCode(c)}'`
        : `U+${c.toString(16).toUpperCase().padStart(4, "0")}`;
    return this.#fail(
      JSON_ISSUE_CODES.unexpectedCharacter,
      section,
      `Unexpected character ${shown}. ${message}`,
    );
  }

  #fail(
    code: IssueCode,
    section: string,
    message: string,
    at = this.#pos,
  ): never {
    throw new Fatal(this.#issue(code, section, message, "error", at));
  }

  #report(
    code: IssueCode,
    section: string,
    message: string,
    severity: ValidationIssue["severity"],
    at = this.#pos,
  ): void {
    if (this.#capped) {
      if (severity === "error") {
        this.#keepErrorVisible(
          this.#issue(code, section, message, severity, at),
        );
      }
      return;
    }
    if (this.#issues.length >= this.#settings.maxIssues) {
      this.#issues.push(tooManyIssues(this.#settings.maxIssues));
      this.#capped = true;
      if (severity === "error") {
        this.#keepErrorVisible(
          this.#issue(code, section, message, severity, at),
        );
      }
      return;
    }
    this.#issues.push(this.#issue(code, section, message, severity, at));
  }

  /** After the cap, keep one error visible so validity stays correct. */
  #keepErrorVisible(issue: ValidationIssue): void {
    if (!this.#issues.some((existing) => existing.severity === "error")) {
      this.#issues.push(issue);
    }
  }

  #issue(
    code: IssueCode,
    section: string,
    message: string,
    severity: ValidationIssue["severity"],
    offset: number,
  ): ValidationIssue {
    const issue: ValidationIssue = {
      code,
      severity,
      message,
      location: this.#location(offset),
      standardReference: { id: STANDARD_ID, section },
    };
    const path = this.#path();
    if (path !== undefined) issue.path = path;
    return issue;
  }

  /** JSON Pointer (RFC 6901) of the value being parsed; undefined at top level. */
  #path(): string | undefined {
    return this.#stack.length === 0 ? undefined : this.#pointer();
  }

  /** Token of the value being parsed within the innermost container. */
  #token(): Token {
    const top = this.#stack.at(-1);
    if (top === undefined) return undefined;
    return top.kind === "array" ? top.value.length : top.key;
  }

  /** Only called when an issue is reported; amortized O(1) via frame caches. */
  #pointer(): string {
    const stack = this.#stack;
    const top = stack.at(-1);
    if (top === undefined) return "";
    let i = stack.length - 1;
    while (i > 0 && stack[i]?.pointer === undefined) i--;
    let pointer = stack[i]?.pointer ?? "";
    for (; i < stack.length; i++) {
      const frame = stack[i] as Frame;
      if (frame.pointer === undefined) {
        if (frame.token !== undefined) {
          pointer += `/${escapeToken(frame.token)}`;
        }
        frame.pointer = pointer;
      }
      pointer = frame.pointer;
    }
    const token = top.kind === "array" ? top.value.length : top.key;
    return `${pointer}/${escapeToken(token)}`;
  }

  /** 1-based line and column (UTF-16 code units); 0-based offset. */
  #location(offset: number): { line: number; column: number; offset: number } {
    if (this.#lineStarts === undefined) {
      const starts = [0];
      const text = this.#text;
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c === 0x0a) starts.push(i + 1);
        else if (c === 0x0d && text.charCodeAt(i + 1) !== 0x0a)
          starts.push(i + 1);
      }
      this.#lineStarts = starts;
    }
    const starts = this.#lineStarts;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - (starts[lo] ?? 0) + 1, offset };
  }
}

function isDigit(c: number): boolean {
  return c >= 0x30 && c <= 0x39;
}

function isLow(c: number): boolean {
  return c >= 0xdc00 && c <= 0xdfff;
}

function escapeToken(token: string | number): string {
  return String(token).replaceAll("~", "~0").replaceAll("/", "~1");
}
