/**
 * Static screen for catastrophic-backtracking ("ReDoS") constructs in
 * ECMA-262 patterns. Conservative and dependency-free: it flags
 *
 * - a repeated group that itself contains a repetition (nested
 *   quantifiers, as in `(a+)+`), unless every iteration must start with a
 *   literal character that nothing else inside the group can match (as in
 *   `(-[a-z]+)*`);
 * - a repeated group with alternatives that may overlap: an empty or
 *   optional alternative, one that starts with a class, or two that start
 *   with the same character (as in `(x|x)*` or `(\w|\d)+`).
 *
 * It does not catch every super-linear pattern (for example adjacent
 * overlapping repetitions such as `\d+\d+$` are polynomial); the input
 * length cap bounds those.
 */

interface Quantifier {
  min: number;
  max: number;
}

type Node =
  | { kind: "atom"; text: string; literal?: string; quant?: Quantifier }
  | { kind: "group"; alts: Node[][]; lookaround: boolean; quant?: Quantifier };

const CLASS_ESCAPES = "dDwWsSpP";
const CONTROL: Record<string, string> = {
  n: "\n",
  t: "\t",
  r: "\r",
  f: "\f",
  v: "\v",
};

class PatternParser {
  i = 0;
  constructor(readonly src: string) {}

  alternatives(): Node[][] {
    const alts: Node[][] = [[]];
    while (this.i < this.src.length) {
      const c = this.src[this.i];
      if (c === ")") break;
      if (c === "|") {
        alts.push([]);
        this.i++;
        continue;
      }
      const node = this.atom();
      if (node === null) continue;
      const quant = this.quantifier();
      if (quant !== undefined) node.quant = quant;
      (alts[alts.length - 1] as Node[]).push(node);
    }
    return alts;
  }

  atom(): Node | null {
    const { src } = this;
    const start = this.i;
    const c = src[this.i] as string;
    if (c === "(") {
      this.i++;
      let lookaround = false;
      if (src.startsWith("?:", this.i)) this.i += 2;
      else if (src.startsWith("?=", this.i) || src.startsWith("?!", this.i)) {
        this.i += 2;
        lookaround = true;
      } else if (
        src.startsWith("?<=", this.i) ||
        src.startsWith("?<!", this.i)
      ) {
        this.i += 3;
        lookaround = true;
      } else if (src.startsWith("?<", this.i))
        this.i = src.indexOf(">", this.i) + 1;
      const alts = this.alternatives();
      this.i++; // ")"
      return { kind: "group", alts, lookaround };
    }
    if (c === "[") {
      let j = this.i + 1;
      if (src[j] === "^") j++;
      while (j < src.length && src[j] !== "]") j += src[j] === "\\" ? 2 : 1;
      this.i = j + 1;
      return { kind: "atom", text: src.slice(start, this.i) };
    }
    if (c === "\\") {
      const n = src[this.i + 1] ?? "";
      this.i += 2;
      if (n === "b" || n === "B") return null;
      if ((n === "u" || n === "p" || n === "P") && src[this.i] === "{")
        this.i = src.indexOf("}", this.i) + 1;
      else if (n === "u") this.i += 4;
      else if (n === "x") this.i += 2;
      else if (n === "c") this.i += 1;
      else if (n === "k") this.i = src.indexOf(">", this.i) + 1;
      else if (/[0-9]/.test(n))
        while (/[0-9]/.test(src[this.i] ?? "")) this.i++;
      const text = src.slice(start, this.i);
      if (CLASS_ESCAPES.includes(n) || /[1-9k]/.test(n))
        return { kind: "atom", text };
      if (n === "u" || n === "x") {
        const hex = text.slice(2).replace(/[{}]/g, "");
        return {
          kind: "atom",
          text,
          literal: String.fromCodePoint(parseInt(hex, 16)),
        };
      }
      return { kind: "atom", text, literal: CONTROL[n] ?? n };
    }
    if (c === "^" || c === "$") {
      this.i++;
      return null;
    }
    const cp = src.codePointAt(this.i) ?? 0;
    this.i += cp > 0xffff ? 2 : 1;
    const text = src.slice(start, this.i);
    return c === "."
      ? { kind: "atom", text }
      : { kind: "atom", text, literal: text };
  }

  quantifier(): Quantifier | undefined {
    const { src } = this;
    const c = src[this.i];
    let quant: Quantifier | undefined;
    if (c === "*") quant = { min: 0, max: Infinity };
    else if (c === "+") quant = { min: 1, max: Infinity };
    else if (c === "?") quant = { min: 0, max: 1 };
    else if (c === "{") {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(this.i));
      if (m) {
        const min = Number(m[1]);
        const max = m[2] === undefined ? min : m[3] ? Number(m[3]) : Infinity;
        this.i += m[0].length - 1;
        quant = { min, max };
      }
    }
    if (quant === undefined) return undefined;
    this.i++;
    if (src[this.i] === "?") this.i++;
    return quant;
  }
}

const repeats = (node: Node) => node.quant !== undefined && node.quant.max > 1;

function containsRepeat(alts: Node[][]): boolean {
  return alts.some((seq) =>
    seq.some(
      (node) =>
        repeats(node) || (node.kind === "group" && containsRepeat(node.alts)),
    ),
  );
}

function atomsOf(seq: Node[]): Extract<Node, { kind: "atom" }>[] {
  return seq.flatMap((node) =>
    node.kind === "atom" ? [node] : node.alts.flatMap((alt) => atomsOf(alt)),
  );
}

function canMatch(
  atom: Extract<Node, { kind: "atom" }>,
  char: string,
): boolean {
  if (atom.literal !== undefined) return atom.literal === char;
  try {
    return new RegExp(`^(?:${atom.text})$`, "u").test(char);
  } catch {
    return true;
  }
}

/** Mandatory literal that starts every match of `seq`, if any. */
function leadingLiteral(seq: Node[]): string | undefined {
  const first = seq[0];
  if (first?.kind !== "atom" || first.literal === undefined) return undefined;
  if (
    first.quant !== undefined &&
    (first.quant.min < 1 || first.quant.max !== 1)
  )
    return undefined;
  return first.literal;
}

/** Every iteration starts with a literal nothing else in the group can match. */
function delimited(seq: Node[]): boolean {
  const literal = leadingLiteral(seq);
  if (literal === undefined) return false;
  return atomsOf(seq.slice(1)).every((atom) => !canMatch(atom, literal));
}

function overlapping(alts: Node[][]): boolean {
  const firsts = alts.map(leadingLiteral);
  if (firsts.some((first) => first === undefined)) return true;
  return new Set(firsts).size !== firsts.length;
}

function check(alts: Node[][]): string | undefined {
  for (const seq of alts) {
    for (const node of seq) {
      if (node.kind !== "group") continue;
      const inner = check(node.alts);
      if (inner) return inner;
      if (!repeats(node) || node.lookaround) continue;
      if (node.alts.length === 1) {
        const body = node.alts[0] as Node[];
        if (containsRepeat(node.alts) && !delimited(body))
          return "a repeated group contains a repetition (nested quantifier)";
      } else {
        if (containsRepeat(node.alts))
          return "a repeated alternation contains a repetition";
        if (overlapping(node.alts))
          return "a repeated alternation has branches that may overlap";
      }
    }
  }
  return undefined;
}

/** Reason the (syntactically valid) pattern may backtrack catastrophically, else undefined. */
export function unsafePatternReason(pattern: string): string | undefined {
  try {
    return check(new PatternParser(pattern).alternatives());
  } catch {
    return undefined;
  }
}

/** Default cap on the length of a string tested against `pattern` / `patternProperties`. */
export const DEFAULT_MAX_PATTERN_INPUT_LENGTH = 10_000;
