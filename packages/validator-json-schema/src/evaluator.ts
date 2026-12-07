import type { ValidationIssue } from "@strictly-validator-kit/core";
import type { JsonValue } from "@strictly-validator-kit/validator-json";
import { resolveReference } from "@strictly-validator-kit/validator-uri";

export const STANDARD_ID = "json-schema-2020-12";
export const META_SCHEMA_URI = "https://json-schema.org/draft/2020-12/schema";
const VOCAB = "https://json-schema.org/draft/2020-12/vocab/";
const KNOWN_VOCABULARIES = new Set(
  [
    "core",
    "applicator",
    "unevaluated",
    "validation",
    "meta-data",
    "format-annotation",
    "content",
  ].map((name) => VOCAB + name),
);

type JsonObject = { [key: string]: JsonValue };

/** A schema that cannot be used: invalid reference, unknown vocabulary, ... */
export class SchemaError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

class EvaluationLimit {}

export const SINGLE = [
  "additionalProperties",
  "propertyNames",
  "items",
  "contains",
  "not",
  "if",
  "then",
  "else",
  "unevaluatedItems",
  "unevaluatedProperties",
  "contentSchema",
];
export const ARRAY = ["allOf", "anyOf", "oneOf", "prefixItems"];
export const MAP = [
  "properties",
  "patternProperties",
  "$defs",
  "dependentSchemas",
];

const VALIDATION_KEYWORDS = new Set([
  "type",
  "enum",
  "const",
  "multipleOf",
  "maximum",
  "exclusiveMaximum",
  "minimum",
  "exclusiveMinimum",
  "maxLength",
  "minLength",
  "pattern",
  "maxItems",
  "minItems",
  "uniqueItems",
  "maxContains",
  "minContains",
  "maxProperties",
  "minProperties",
  "required",
  "dependentRequired",
]);

const SECTIONS: Record<string, string> = {
  type: "Validation 6.1.1",
  enum: "Validation 6.1.2",
  const: "Validation 6.1.3",
  multipleOf: "Validation 6.2.1",
  maximum: "Validation 6.2.2",
  exclusiveMaximum: "Validation 6.2.3",
  minimum: "Validation 6.2.4",
  exclusiveMinimum: "Validation 6.2.5",
  maxLength: "Validation 6.3.1",
  minLength: "Validation 6.3.2",
  pattern: "Validation 6.3.3",
  maxItems: "Validation 6.4.1",
  minItems: "Validation 6.4.2",
  uniqueItems: "Validation 6.4.3",
  maxContains: "Validation 6.4.4",
  minContains: "Validation 6.4.5",
  maxProperties: "Validation 6.5.1",
  minProperties: "Validation 6.5.2",
  required: "Validation 6.5.3",
  dependentRequired: "Validation 6.5.4",
  allOf: "Core 10.2.1.1",
  anyOf: "Core 10.2.1.2",
  oneOf: "Core 10.2.1.3",
  not: "Core 10.2.1.4",
  contains: "Core 10.3.1.3",
  additionalProperties: "Core 10.3.2.3",
  unevaluatedItems: "Core 11.2",
  unevaluatedProperties: "Core 11.3",
  falseSchema: "Core 4.3.2",
};

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const kebab = (keyword: string) =>
  keyword.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

const escapePointer = (token: string) =>
  token.replace(/~/g, "~0").replace(/\//g, "~1");

function stripFragment(uri: string): string {
  const hash = uri.indexOf("#");
  return hash === -1 ? uri : uri.slice(0, hash);
}

/** Schema resources, anchors, and base URIs, indexed once (Core §8.2, §9). */
export class Registry {
  readonly resources = new Map<string, JsonValue>();
  readonly anchors = new Map<string, JsonValue>();
  readonly dynamicAnchors = new Map<string, Map<string, JsonValue>>();
  readonly baseOf = new WeakMap<object, string>();
  /** $ref / $dynamicRef values found per indexed document, resolved to absolute URIs. */
  readonly references = new Map<JsonValue, string[]>();
  /** The indexed document that holds each resource URI. */
  readonly documentOf = new Map<string, JsonValue>();
  #document: JsonValue = null;

  add(schema: JsonValue, base: string): void {
    const refs: string[] = [];
    this.resources.set(stripFragment(base), schema);
    this.documentOf.set(stripFragment(base), schema);
    this.#document = schema;
    this.#index(schema, base, refs);
    this.references.set(schema, refs);
  }

  #index(node: JsonValue, base: string, refs: string[]): void {
    if (!isObject(node)) return;
    if (typeof node.$id === "string") {
      base = stripFragment(resolve(base, node.$id));
      this.resources.set(base, node);
      this.documentOf.set(base, this.#document);
    }
    this.baseOf.set(node, base);
    if (typeof node.$anchor === "string")
      this.anchors.set(`${base}#${node.$anchor}`, node);
    if (typeof node.$dynamicAnchor === "string") {
      this.anchors.set(`${base}#${node.$dynamicAnchor}`, node);
      let names = this.dynamicAnchors.get(base);
      if (names === undefined)
        this.dynamicAnchors.set(base, (names = new Map()));
      names.set(node.$dynamicAnchor, node);
    }
    for (const keyword of ["$ref", "$dynamicRef"]) {
      const ref = node[keyword];
      if (typeof ref === "string") refs.push(resolve(base, ref));
    }
    for (const keyword of SINGLE) {
      if (keyword in node) this.#index(node[keyword] as JsonValue, base, refs);
    }
    for (const keyword of ARRAY) {
      const list = node[keyword];
      if (Array.isArray(list))
        for (const sub of list) this.#index(sub, base, refs);
    }
    for (const keyword of MAP) {
      const map = node[keyword];
      if (isObject(map))
        for (const sub of Object.values(map)) this.#index(sub, base, refs);
    }
  }

  lookup(absolute: string): JsonValue | undefined {
    const hash = absolute.indexOf("#");
    const uri = hash === -1 ? absolute : absolute.slice(0, hash);
    const fragment = hash === -1 ? "" : absolute.slice(hash + 1);
    const resource = this.resources.get(uri);
    if (resource === undefined) return undefined;
    if (fragment === "") return resource;
    if (!fragment.startsWith("/"))
      return this.anchors.get(`${uri}#${fragment}`);
    let pointer: string;
    try {
      pointer = decodeURIComponent(fragment);
    } catch {
      return undefined;
    }
    let node: JsonValue | undefined = resource;
    for (const raw of pointer.split("/").slice(1)) {
      const token = raw.replace(/~1/g, "/").replace(/~0/g, "~");
      if (Array.isArray(node))
        node = /^(0|[1-9]\d*)$/.test(token) ? node[Number(token)] : undefined;
      else if (isObject(node) && Object.hasOwn(node, token)) node = node[token];
      else return undefined;
      if (node === undefined) return undefined;
    }
    return node;
  }
}

function resolve(base: string, reference: string): string {
  try {
    return resolveReference(base, reference);
  } catch {
    throw new SchemaError(
      "json-schema.unresolved-reference",
      `Invalid URI reference "${reference}" (base ${base})`,
    );
  }
}

/** Whether the schema's meta-schema enables the validation vocabulary; throws on unknown required vocabularies. */
export function validationVocabularyEnabled(
  registry: Registry,
  schema: JsonValue,
): boolean {
  if (!isObject(schema) || typeof schema.$schema !== "string") return true;
  if (schema.$schema === META_SCHEMA_URI) return true;
  const meta = registry.lookup(schema.$schema);
  if (!isObject(meta) || !isObject(meta.$vocabulary)) return true;
  for (const [vocabulary, required] of Object.entries(meta.$vocabulary)) {
    if (required === true && !KNOWN_VOCABULARIES.has(vocabulary)) {
      throw new SchemaError(
        "json-schema.unsupported-vocabulary",
        `Required vocabulary is not supported: ${vocabulary}`,
      );
    }
  }
  return Object.hasOwn(meta.$vocabulary, `${VOCAB}validation`);
}

interface Result {
  valid: boolean;
  errors: ValidationIssue[];
  props: Set<string>;
  items: Set<number> | "all";
}

const MAX_STEPS_BETWEEN_CHECKPOINTS = 256;
const MAX_EVALUATION_DEPTH = 4096;

/** Evaluates instances against indexed schemas (Core §7, §10, §11; Validation §6). */
export class Evaluator {
  readonly #registry: Registry;
  readonly #validation: boolean;
  readonly #checkpoint: () => void;
  readonly #active = new Set<string>();
  readonly #scope: string[] = [];
  readonly #regexps = new Map<string, RegExp>();
  readonly #maxPatternInput: number;
  #steps = 0;

  constructor(
    registry: Registry,
    validation: boolean,
    checkpoint: () => void,
    maxPatternInput = Number.POSITIVE_INFINITY,
  ) {
    this.#registry = registry;
    this.#validation = validation;
    this.#checkpoint = checkpoint;
    this.#maxPatternInput = maxPatternInput;
  }

  /** Returns the error issues of `instance` against `schema`. */
  run(schema: JsonValue, instance: JsonValue): ValidationIssue[] {
    try {
      const seen = new Set<string>();
      return this.#eval(schema, instance, "", "#").errors.filter((issue) => {
        const key = `${issue.code}|${issue.path}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    } catch (error) {
      if (error instanceof EvaluationLimit) {
        return [
          {
            code: "json-schema.evaluation-limit",
            severity: "error",
            message:
              "Evaluation stopped: a reference cycle does not consume the instance, or evaluation is nested too deeply",
            standardReference: { id: STANDARD_ID, section: "Core 9.4.1" },
          },
        ];
      }
      throw error;
    }
  }

  #eval(
    schema: JsonValue,
    instance: JsonValue,
    ip: string,
    sp: string,
  ): Result {
    const result: Result = {
      valid: true,
      errors: [],
      props: new Set(),
      items: new Set(),
    };
    if (schema === true) return result;
    if (schema === false) {
      this.#fail(
        result,
        "falseSchema",
        "false-schema",
        "The false schema rejects every value",
        ip,
        sp,
      );
      return result;
    }
    if (!isObject(schema)) return result;
    if (++this.#steps % MAX_STEPS_BETWEEN_CHECKPOINTS === 0) this.#checkpoint();

    const key = `${this.#nodeKey(schema)}|${ip}`;
    if (this.#active.has(key) || this.#active.size > MAX_EVALUATION_DEPTH)
      throw new EvaluationLimit();
    this.#active.add(key);
    const base = this.#registry.baseOf.get(schema);
    const pushed =
      base !== undefined && base !== this.#scope[this.#scope.length - 1];
    if (pushed) this.#scope.push(base);
    try {
      this.#keywords(schema, instance, ip, sp, base ?? "", result);
    } finally {
      if (pushed) this.#scope.pop();
      this.#active.delete(key);
    }
    return result;
  }

  #counter = 0;
  readonly #nodeIds = new WeakMap<object, number>();
  #nodeKey(node: object): number {
    let id = this.#nodeIds.get(node);
    if (id === undefined) this.#nodeIds.set(node, (id = ++this.#counter));
    return id;
  }

  #fail(
    result: Result,
    keyword: string,
    code: string,
    message: string,
    ip: string,
    sp: string,
  ): void {
    result.valid = false;
    const issue: ValidationIssue = {
      code: `json-schema.${code}`,
      severity: "error",
      message: `${message} (at ${sp})`,
      path: ip,
    };
    const section = SECTIONS[keyword];
    if (section !== undefined)
      issue.standardReference = { id: STANDARD_ID, section };
    result.errors.push(issue);
  }

  /** Applies an in-place subschema result: errors on failure, annotations on success. */
  #apply(result: Result, sub: Result): void {
    if (!sub.valid) {
      result.valid = false;
      result.errors.push(...sub.errors);
      return;
    }
    this.#annotate(result, sub);
  }

  /** Like #apply(#eval(...)), but a false subschema fails with the keyword's own code. */
  #applyKeyword(
    result: Result,
    keyword: string,
    sub: JsonValue,
    instance: JsonValue,
    ip: string,
    sp: string,
  ): void {
    if (sub === false) {
      const what =
        keyword === "additionalProperties"
          ? "Additional property"
          : keyword === "unevaluatedItems"
            ? "Unevaluated item"
            : "Unevaluated property";
      this.#fail(
        result,
        keyword,
        kebab(keyword),
        `${what} is not allowed`,
        ip,
        sp,
      );
      return;
    }
    this.#apply(result, this.#eval(sub, instance, ip, sp));
  }

  #annotate(result: Result, sub: Result): void {
    for (const name of sub.props) result.props.add(name);
    if (sub.items === "all") result.items = "all";
    else if (result.items !== "all")
      for (const i of sub.items) result.items.add(i);
  }

  #keywords(
    s: JsonObject,
    instance: JsonValue,
    ip: string,
    sp: string,
    base: string,
    result: Result,
  ): void {
    const v = (keyword: string) =>
      !VALIDATION_KEYWORDS.has(keyword) || this.#validation;
    const has = (keyword: string) => Object.hasOwn(s, keyword) && v(keyword);

    if (typeof s.$ref === "string") {
      const target = this.#resolveRef(base, s.$ref);
      this.#apply(result, this.#eval(target, instance, ip, `${sp}/$ref`));
    }
    if (typeof s.$dynamicRef === "string") {
      const target = this.#resolveDynamicRef(base, s.$dynamicRef);
      this.#apply(
        result,
        this.#eval(target, instance, ip, `${sp}/$dynamicRef`),
      );
    }

    if (has("type")) {
      const types = Array.isArray(s.type) ? s.type : [s.type];
      if (!types.some((t) => matchesType(instance, t as string))) {
        this.#fail(
          result,
          "type",
          "type",
          `Expected type ${types.join(" or ")}, got ${typeOf(instance)}`,
          ip,
          `${sp}/type`,
        );
      }
    }
    if (
      has("enum") &&
      Array.isArray(s.enum) &&
      !s.enum.some((e) => deepEqual(e, instance))
    ) {
      this.#fail(
        result,
        "enum",
        "enum",
        "Value is not one of the enum values",
        ip,
        `${sp}/enum`,
      );
    }
    if (has("const") && !deepEqual(s.const as JsonValue, instance)) {
      this.#fail(
        result,
        "const",
        "const",
        "Value does not equal const",
        ip,
        `${sp}/const`,
      );
    }

    if (typeof instance === "number")
      this.#number(s, instance, ip, sp, result, has);
    if (typeof instance === "string")
      this.#string(s, instance, ip, sp, result, has);

    for (const keyword of ["allOf", "anyOf", "oneOf"]) {
      const list = s[keyword];
      if (!Array.isArray(list)) continue;
      const subs = list.map((sub, i) =>
        this.#eval(sub, instance, ip, `${sp}/${keyword}/${i}`),
      );
      const passed = subs.filter((r) => r.valid);
      for (const r of passed) this.#annotate(result, r);
      if (keyword === "allOf") {
        for (const r of subs) if (!r.valid) this.#apply(result, r);
      } else if (keyword === "anyOf" && passed.length === 0) {
        this.#fail(
          result,
          keyword,
          "any-of",
          "Value matches none of the anyOf subschemas",
          ip,
          `${sp}/anyOf`,
        );
      } else if (keyword === "oneOf" && passed.length !== 1) {
        this.#fail(
          result,
          keyword,
          "one-of",
          `Value matches ${passed.length} oneOf subschemas, expected exactly 1`,
          ip,
          `${sp}/oneOf`,
        );
      }
    }
    if (
      "not" in s &&
      this.#eval(s.not as JsonValue, instance, ip, `${sp}/not`).valid
    ) {
      this.#fail(
        result,
        "not",
        "not",
        "Value must not match the not subschema",
        ip,
        `${sp}/not`,
      );
    }
    if ("if" in s) {
      const condition = this.#eval(s.if as JsonValue, instance, ip, `${sp}/if`);
      if (condition.valid) {
        this.#annotate(result, condition);
        if ("then" in s)
          this.#apply(
            result,
            this.#eval(s.then as JsonValue, instance, ip, `${sp}/then`),
          );
      } else if ("else" in s) {
        this.#apply(
          result,
          this.#eval(s.else as JsonValue, instance, ip, `${sp}/else`),
        );
      }
    }

    if (Array.isArray(instance)) this.#array(s, instance, ip, sp, result, has);
    if (isObject(instance)) this.#object(s, instance, ip, sp, result, has);
  }

  #resolveRef(base: string, ref: string): JsonValue {
    const absolute = resolve(base, ref);
    const target = this.#registry.lookup(absolute);
    if (target === undefined) {
      throw new SchemaError(
        "json-schema.unresolved-reference",
        `Cannot resolve reference ${absolute}`,
      );
    }
    return target;
  }

  /** $dynamicRef (Core §8.2.3.2): dynamic only when the initial target is a matching $dynamicAnchor. */
  #resolveDynamicRef(base: string, ref: string): JsonValue {
    const absolute = resolve(base, ref);
    const initial = this.#resolveRef(base, ref);
    const hash = absolute.indexOf("#");
    const fragment = hash === -1 ? "" : absolute.slice(hash + 1);
    if (fragment === "" || fragment.startsWith("/")) return initial;
    if (!isObject(initial) || initial.$dynamicAnchor !== fragment)
      return initial;
    for (const scope of this.#scope) {
      const found = this.#registry.dynamicAnchors.get(scope)?.get(fragment);
      if (found !== undefined) return found;
    }
    return initial;
  }

  #number(
    s: JsonObject,
    n: number,
    ip: string,
    sp: string,
    result: Result,
    has: (k: string) => boolean,
  ): void {
    const check = (keyword: string, ok: boolean, message: string) => {
      if (has(keyword) && typeof s[keyword] === "number" && !ok)
        this.#fail(
          result,
          keyword,
          kebab(keyword),
          message,
          ip,
          `${sp}/${keyword}`,
        );
    };
    const limit = (keyword: string) => s[keyword] as number;
    check(
      "multipleOf",
      isMultipleOf(n, limit("multipleOf")),
      `${n} is not a multiple of ${limit("multipleOf")}`,
    );
    check(
      "maximum",
      n <= limit("maximum"),
      `${n} is greater than ${limit("maximum")}`,
    );
    check(
      "exclusiveMaximum",
      n < limit("exclusiveMaximum"),
      `${n} is not less than ${limit("exclusiveMaximum")}`,
    );
    check(
      "minimum",
      n >= limit("minimum"),
      `${n} is less than ${limit("minimum")}`,
    );
    check(
      "exclusiveMinimum",
      n > limit("exclusiveMinimum"),
      `${n} is not greater than ${limit("exclusiveMinimum")}`,
    );
  }

  #string(
    s: JsonObject,
    text: string,
    ip: string,
    sp: string,
    result: Result,
    has: (k: string) => boolean,
  ): void {
    let length = -1;
    const codePoints = () =>
      length === -1 ? (length = [...text].length) : length;
    if (
      has("maxLength") &&
      typeof s.maxLength === "number" &&
      codePoints() > s.maxLength
    )
      this.#fail(
        result,
        "maxLength",
        "max-length",
        `String is longer than ${s.maxLength}`,
        ip,
        `${sp}/maxLength`,
      );
    if (
      has("minLength") &&
      typeof s.minLength === "number" &&
      codePoints() < s.minLength
    )
      this.#fail(
        result,
        "minLength",
        "min-length",
        `String is shorter than ${s.minLength}`,
        ip,
        `${sp}/minLength`,
      );
    if (
      has("pattern") &&
      typeof s.pattern === "string" &&
      text.length > this.#maxPatternInput
    )
      this.#fail(
        result,
        "pattern",
        "pattern-input-too-long",
        `String is longer than ${this.#maxPatternInput}, the limit for pattern tests`,
        ip,
        `${sp}/pattern`,
      );
    else if (
      has("pattern") &&
      typeof s.pattern === "string" &&
      !this.#regexp(s.pattern).test(text)
    )
      this.#fail(
        result,
        "pattern",
        "pattern",
        `String does not match /${s.pattern}/`,
        ip,
        `${sp}/pattern`,
      );
  }

  #regexp(pattern: string): RegExp {
    let regexp = this.#regexps.get(pattern);
    if (regexp === undefined) {
      try {
        regexp = new RegExp(pattern, "u");
      } catch {
        throw new SchemaError(
          "json-schema.invalid-pattern",
          `Invalid ECMA-262 regular expression: ${pattern}`,
        );
      }
      this.#regexps.set(pattern, regexp);
    }
    return regexp;
  }

  #array(
    s: JsonObject,
    list: JsonValue[],
    ip: string,
    sp: string,
    result: Result,
    has: (k: string) => boolean,
  ): void {
    const evaluated = new Set<number>();
    let all = false;
    let prefix = 0;
    if (Array.isArray(s.prefixItems)) {
      prefix = s.prefixItems.length;
      for (let i = 0; i < Math.min(prefix, list.length); i++) {
        this.#apply(
          result,
          this.#eval(
            s.prefixItems[i] as JsonValue,
            list[i] as JsonValue,
            `${ip}/${i}`,
            `${sp}/prefixItems/${i}`,
          ),
        );
        evaluated.add(i);
      }
    }
    if ("items" in s) {
      for (let i = prefix; i < list.length; i++) {
        this.#apply(
          result,
          this.#eval(
            s.items as JsonValue,
            list[i] as JsonValue,
            `${ip}/${i}`,
            `${sp}/items`,
          ),
        );
      }
      all = true;
    }
    if ("contains" in s) {
      const matched: number[] = [];
      list.forEach((item, i) => {
        if (
          this.#eval(
            s.contains as JsonValue,
            item,
            `${ip}/${i}`,
            `${sp}/contains`,
          ).valid
        )
          matched.push(i);
      });
      for (const i of matched) evaluated.add(i);
      const min =
        has("minContains") && typeof s.minContains === "number"
          ? s.minContains
          : 1;
      if (matched.length < min) {
        const keyword = has("minContains") ? "minContains" : "contains";
        this.#fail(
          result,
          keyword,
          kebab(keyword),
          `Array contains ${matched.length} matching items, expected at least ${min}`,
          ip,
          `${sp}/${keyword}`,
        );
      }
      if (
        has("maxContains") &&
        typeof s.maxContains === "number" &&
        matched.length > s.maxContains
      ) {
        this.#fail(
          result,
          "maxContains",
          "max-contains",
          `Array contains ${matched.length} matching items, expected at most ${s.maxContains}`,
          ip,
          `${sp}/maxContains`,
        );
      }
    }
    if (
      has("maxItems") &&
      typeof s.maxItems === "number" &&
      list.length > s.maxItems
    )
      this.#fail(
        result,
        "maxItems",
        "max-items",
        `Array has more than ${s.maxItems} items`,
        ip,
        `${sp}/maxItems`,
      );
    if (
      has("minItems") &&
      typeof s.minItems === "number" &&
      list.length < s.minItems
    )
      this.#fail(
        result,
        "minItems",
        "min-items",
        `Array has fewer than ${s.minItems} items`,
        ip,
        `${sp}/minItems`,
      );
    if (has("uniqueItems") && s.uniqueItems === true) {
      outer: for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          if (deepEqual(list[i] as JsonValue, list[j] as JsonValue)) {
            this.#fail(
              result,
              "uniqueItems",
              "unique-items",
              `Items ${i} and ${j} are equal`,
              ip,
              `${sp}/uniqueItems`,
            );
            break outer;
          }
        }
      }
    }
    this.#annotate(result, {
      valid: true,
      errors: [],
      props: new Set(),
      items: all ? "all" : evaluated,
    });

    if ("unevaluatedItems" in s && result.items !== "all") {
      const done = result.items;
      for (let i = 0; i < list.length; i++) {
        if (done.has(i)) continue;
        this.#applyKeyword(
          result,
          "unevaluatedItems",
          s.unevaluatedItems as JsonValue,
          list[i] as JsonValue,
          `${ip}/${i}`,
          `${sp}/unevaluatedItems`,
        );
      }
      result.items = "all";
    }
  }

  #object(
    s: JsonObject,
    object: JsonObject,
    ip: string,
    sp: string,
    result: Result,
    has: (k: string) => boolean,
  ): void {
    const keys = Object.keys(object);
    const matched = new Set<string>();
    const at = (key: string) => `${ip}/${escapePointer(key)}`;
    if (isObject(s.properties)) {
      for (const key of keys) {
        if (!Object.hasOwn(s.properties, key)) continue;
        matched.add(key);
        this.#apply(
          result,
          this.#eval(
            s.properties[key] as JsonValue,
            object[key] as JsonValue,
            at(key),
            `${sp}/properties/${escapePointer(key)}`,
          ),
        );
      }
    }
    if (isObject(s.patternProperties)) {
      for (const [pattern, sub] of Object.entries(s.patternProperties)) {
        const regexp = this.#regexp(pattern);
        for (const key of keys) {
          if (key.length > this.#maxPatternInput) {
            this.#fail(
              result,
              "patternProperties",
              "pattern-input-too-long",
              `Property name is longer than ${this.#maxPatternInput}, the limit for pattern tests`,
              at(key),
              `${sp}/patternProperties/${escapePointer(pattern)}`,
            );
            continue;
          }
          if (!regexp.test(key)) continue;
          matched.add(key);
          this.#apply(
            result,
            this.#eval(
              sub,
              object[key] as JsonValue,
              at(key),
              `${sp}/patternProperties/${escapePointer(pattern)}`,
            ),
          );
        }
      }
    }
    const evaluated = new Set(matched);
    if ("additionalProperties" in s) {
      for (const key of keys) {
        if (matched.has(key)) continue;
        evaluated.add(key);
        this.#applyKeyword(
          result,
          "additionalProperties",
          s.additionalProperties as JsonValue,
          object[key] as JsonValue,
          at(key),
          `${sp}/additionalProperties`,
        );
      }
    }
    if ("propertyNames" in s) {
      for (const key of keys) {
        const names = this.#eval(
          s.propertyNames as JsonValue,
          key,
          at(key),
          `${sp}/propertyNames`,
        );
        if (!names.valid) this.#apply(result, names);
      }
    }
    if (has("required") && Array.isArray(s.required)) {
      const missing = s.required.filter(
        (name) => typeof name === "string" && !Object.hasOwn(object, name),
      );
      if (missing.length > 0)
        this.#fail(
          result,
          "required",
          "required",
          `Missing required properties: ${missing.join(", ")}`,
          ip,
          `${sp}/required`,
        );
    }
    if (has("dependentRequired") && isObject(s.dependentRequired)) {
      for (const [name, needed] of Object.entries(s.dependentRequired)) {
        if (!Object.hasOwn(object, name) || !Array.isArray(needed)) continue;
        const missing = needed.filter(
          (n) => typeof n === "string" && !Object.hasOwn(object, n),
        );
        if (missing.length > 0)
          this.#fail(
            result,
            "dependentRequired",
            "dependent-required",
            `Property ${name} requires ${missing.join(", ")}`,
            ip,
            `${sp}/dependentRequired`,
          );
      }
    }
    if (isObject(s.dependentSchemas)) {
      for (const [name, sub] of Object.entries(s.dependentSchemas)) {
        if (Object.hasOwn(object, name))
          this.#apply(
            result,
            this.#eval(
              sub,
              object,
              ip,
              `${sp}/dependentSchemas/${escapePointer(name)}`,
            ),
          );
      }
    }
    if (
      has("maxProperties") &&
      typeof s.maxProperties === "number" &&
      keys.length > s.maxProperties
    )
      this.#fail(
        result,
        "maxProperties",
        "max-properties",
        `Object has more than ${s.maxProperties} properties`,
        ip,
        `${sp}/maxProperties`,
      );
    if (
      has("minProperties") &&
      typeof s.minProperties === "number" &&
      keys.length < s.minProperties
    )
      this.#fail(
        result,
        "minProperties",
        "min-properties",
        `Object has fewer than ${s.minProperties} properties`,
        ip,
        `${sp}/minProperties`,
      );
    for (const key of evaluated) result.props.add(key);

    if ("unevaluatedProperties" in s) {
      for (const key of keys) {
        if (result.props.has(key)) continue;
        this.#applyKeyword(
          result,
          "unevaluatedProperties",
          s.unevaluatedProperties as JsonValue,
          object[key] as JsonValue,
          at(key),
          `${sp}/unevaluatedProperties`,
        );
        result.props.add(key);
      }
    }
  }
}

function typeOf(value: JsonValue): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number")
    return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function matchesType(value: JsonValue, type: string): boolean {
  if (type === "number") return typeof value === "number";
  if (type === "integer")
    return typeof value === "number" && Number.isInteger(value);
  const actual = typeOf(value);
  return actual === type || (actual === "integer" && type === "number");
}

function isMultipleOf(value: number, divisor: number): boolean {
  if (divisor <= 0 || !Number.isFinite(value)) return false;
  const quotient = value / divisor;
  if (!Number.isFinite(quotient)) return false;
  if (Number.isInteger(quotient)) return true;
  const decimals = (n: number) => {
    const text = String(n);
    const exponent = /e([+-]\d+)$/.exec(text);
    const fraction = (text.split("e")[0]?.split(".")[1] ?? "").length;
    return Math.max(0, fraction - (exponent ? Number(exponent[1]) : 0));
  };
  const scale = 10 ** Math.max(decimals(value), decimals(divisor));
  const a = Math.round(value * scale);
  const b = Math.round(divisor * scale);
  return (
    Number.isSafeInteger(a) && Number.isSafeInteger(b) && b !== 0 && a % b === 0
  );
}

export function deepEqual(a: JsonValue, b: JsonValue): boolean {
  if (a === b) return true;
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null
  )
    return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    return a.every((item, i) => deepEqual(item, b[i] as JsonValue));
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(
    (key) =>
      Object.hasOwn(b, key) &&
      deepEqual(a[key] as JsonValue, b[key] as JsonValue),
  );
}
