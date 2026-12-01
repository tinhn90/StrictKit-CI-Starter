/**
 * Project-owned, non-validating XML 1.0 (Fifth Edition) well-formedness
 * checker. Never loads external entities or external DTD subsets.
 * Stops at the first fatal error (§1.2).
 */
import {
  findInvalidChar,
  isChar,
  isNameChar,
  isNameStart,
  isPubidChar,
  isSpace,
} from "./chars.js";

export interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: (XmlElement | string)[];
}

export interface XmlDocument {
  version: string;
  encoding?: string;
  standalone?: boolean;
  doctype?: string;
  root: XmlElement;
}

export interface XmlWarning {
  code: string;
  message: string;
  offset: number;
  section: string;
}

export class XmlError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly offset: number,
    readonly section: string,
  ) {
    super(message);
  }
}

export interface ParseSettings {
  maxDepth: number;
  checkpoint: () => void;
}

/** Caps against entity-expansion attacks ("billion laughs"). */
export const MAX_ENTITY_EXPANSIONS = 100_000;
export const MAX_EXPANDED_CHARACTERS = 1_000_000;
/** Entities (general or parameter) expanded inside one another. */
export const MAX_ENTITY_DEPTH = 64;
/** maxDepth is clamped to this, so element nesting cannot exhaust the call stack. */
export const MAX_ELEMENT_DEPTH = 1000;

interface Entity {
  name: string;
  /** Replacement text of an internal entity. */
  value?: string;
  external: boolean;
  unparsed: boolean;
}

interface AttributeDefault {
  type: string;
  value?: string;
}

const PREDEFINED: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  apos: "'",
  quot: '"',
};

/** A cursor over one piece of text: the document or an entity's replacement text. */
class Scanner {
  i = 0;
  constructor(
    readonly text: string,
    /** Document offset reported for errors inside an entity's replacement text. */
    readonly origin?: number,
  ) {}

  get eof(): boolean {
    return this.i >= this.text.length;
  }
  code(at = this.i): number {
    return this.text.charCodeAt(at);
  }
  starts(literal: string): boolean {
    return this.text.startsWith(literal, this.i);
  }
  codePoint(at = this.i): number {
    return this.text.codePointAt(at) ?? -1;
  }
  skipSpace(): boolean {
    const start = this.i;
    while (this.i < this.text.length && isSpace(this.text.charCodeAt(this.i)))
      this.i++;
    return this.i > start;
  }
  at(offset = this.i): number {
    return this.origin ?? offset;
  }
}

export class XmlParser {
  readonly warnings: XmlWarning[] = [];
  readonly #settings: ParseSettings;
  readonly #general = new Map<string, Entity>();
  readonly #parameter = new Map<string, Entity>();
  readonly #defaults = new Map<string, Map<string, AttributeDefault>>();
  readonly #types = new Map<string, Map<string, string>>();
  readonly #active = new Set<string>();
  #standalone = false;
  #externalSubset = false;
  #parameterReference = false;
  /** §5.1: after an unread parameter entity, later declarations are not processed. */
  #skipDeclarations = false;
  #expansions = 0;
  #expanded = 0;
  #steps = 0;

  constructor(settings: ParseSettings) {
    this.#settings = settings;
  }

  parse(source: string): XmlDocument {
    const text = source.replace(/\r\n?/g, "\n");
    const bad = findInvalidChar(text);
    if (bad !== -1)
      throw new XmlError(
        "xml.invalid-character",
        `U+${(text.codePointAt(bad) ?? 0).toString(16).toUpperCase().padStart(4, "0")} is not a legal XML character`,
        bad,
        "2.2",
      );
    const sc = new Scanner(text);
    const document: Partial<XmlDocument> = { version: "1.0" };
    if (sc.starts("<?xml") && isSpace(sc.code(5)))
      this.#xmlDeclaration(sc, document);
    this.#misc(sc);
    if (sc.starts("<!DOCTYPE")) {
      document.doctype = this.#doctype(sc);
      this.#misc(sc);
    }
    if (sc.eof)
      throw new XmlError(
        "xml.missing-root",
        "The document has no root element",
        sc.i,
        "2.1",
      );
    if (sc.code() !== 0x3c || !isNameStart(sc.codePoint(sc.i + 1)))
      this.#syntax(sc, "Expected the root element", "2.1");
    const root = this.#element(sc, 1);
    this.#misc(sc);
    if (!sc.eof)
      throw new XmlError(
        "xml.content-after-root",
        "Only comments, processing instructions, and white space may follow the root element",
        sc.i,
        "2.1",
      );
    document.root = root;
    return document as XmlDocument;
  }

  // ---- helpers -------------------------------------------------------

  #syntax(sc: Scanner, message: string, section: string): never {
    throw new XmlError("xml.syntax-error", message, sc.at(), section);
  }

  /** Syntax error inside a markup declaration; a `%` there is a PE reference (WFC PEs in Internal Subset). */
  #declSyntax(sc: Scanner, message: string): never {
    if (sc.code() === 0x25)
      throw new XmlError(
        "xml.pe-in-internal-subset",
        "Parameter-entity references may not occur inside markup declarations in the internal subset",
        sc.at(),
        "2.8",
      );
    this.#syntax(sc, message, "2.8");
  }

  #name(sc: Scanner, what: string, section: string): string {
    const start = sc.i;
    const first = sc.codePoint();
    if (!isNameStart(first)) this.#syntax(sc, `Expected ${what}`, section);
    sc.i += first > 0xffff ? 2 : 1;
    for (;;) {
      const cp = sc.codePoint();
      if (sc.eof || !isNameChar(cp)) break;
      sc.i += cp > 0xffff ? 2 : 1;
    }
    return sc.text.slice(start, sc.i);
  }

  #nmtoken(sc: Scanner): string {
    const start = sc.i;
    for (;;) {
      const cp = sc.codePoint();
      if (sc.eof || !isNameChar(cp)) break;
      sc.i += cp > 0xffff ? 2 : 1;
    }
    if (sc.i === start) this.#declSyntax(sc, "Expected a name token");
    return sc.text.slice(start, sc.i);
  }

  #requireSpace(sc: Scanner, message: string) {
    if (!sc.skipSpace()) this.#declSyntax(sc, message);
  }

  #step() {
    if ((++this.#steps & 1023) === 0) this.#settings.checkpoint();
  }

  #warn(code: string, message: string, offset: number, section: string) {
    this.warnings.push({ code, message, offset, section });
  }

  /** WFC Entity Declared applies (§4.1). */
  get #mustDeclare(): boolean {
    return (
      this.#standalone || (!this.#externalSubset && !this.#parameterReference)
    );
  }

  #count(entity: Entity, sc: Scanner, offset: number) {
    this.#expansions++;
    this.#expanded += entity.value?.length ?? 0;
    if (
      this.#expansions > MAX_ENTITY_EXPANSIONS ||
      this.#expanded > MAX_EXPANDED_CHARACTERS
    )
      throw new XmlError(
        "xml.entity-expansion-limit",
        `Entity expansion exceeds the limit (${MAX_ENTITY_EXPANSIONS} expansions or ${MAX_EXPANDED_CHARACTERS} characters)`,
        sc.at(offset),
        "4.1",
      );
  }

  // ---- prolog ----------------------------------------------------------

  #xmlDeclaration(sc: Scanner, document: Partial<XmlDocument>) {
    const fail = (message: string): never => {
      throw new XmlError("xml.invalid-xml-declaration", message, sc.i, "2.8");
    };
    sc.i = 5;
    const attribute = (name: string, required: boolean) => {
      const save = sc.i;
      const hadSpace = sc.skipSpace();
      if (!sc.starts(name)) {
        if (required) fail(`Expected ${name} in the XML declaration`);
        sc.i = save;
        return undefined;
      }
      if (!hadSpace) fail(`White space is required before ${name}`);
      sc.i += name.length;
      sc.skipSpace();
      if (sc.code() !== 0x3d) fail(`Expected = after ${name}`);
      sc.i++;
      sc.skipSpace();
      const quote = sc.code();
      if (quote !== 0x22 && quote !== 0x27) fail(`Expected a quoted ${name}`);
      const end = sc.text.indexOf(String.fromCharCode(quote), sc.i + 1);
      if (end === -1) fail(`Unterminated ${name} value`);
      const value = sc.text.slice(sc.i + 1, end);
      sc.i = end + 1;
      return value;
    };
    const version = attribute("version", true) as string;
    if (!/^1\.[0-9]+$/.test(version))
      fail(`Unsupported XML version "${version}"`);
    document.version = version;
    const encoding = attribute("encoding", false);
    if (encoding !== undefined) {
      if (!/^[A-Za-z][A-Za-z0-9._-]*$/.test(encoding))
        fail(`Invalid encoding name "${encoding}"`);
      document.encoding = encoding;
    }
    const standalone = attribute("standalone", false);
    if (standalone !== undefined) {
      if (standalone !== "yes" && standalone !== "no")
        fail('standalone must be "yes" or "no"');
      this.#standalone = standalone === "yes";
      document.standalone = this.#standalone;
    }
    sc.skipSpace();
    if (!sc.starts("?>")) fail("Expected ?> to close the XML declaration");
    sc.i += 2;
  }

  /** Misc* (§2.8 [27]). */
  #misc(sc: Scanner) {
    for (;;) {
      sc.skipSpace();
      if (sc.starts("<!--")) this.#comment(sc);
      else if (sc.starts("<?")) this.#pi(sc);
      else return;
    }
  }

  #comment(sc: Scanner) {
    const start = sc.i;
    sc.i += 4;
    const end = sc.text.indexOf("--", sc.i);
    if (end === -1) {
      sc.i = start;
      this.#syntax(sc, "Unterminated comment", "2.5");
    }
    if (sc.code(end + 2) !== 0x3e)
      throw new XmlError(
        "xml.invalid-comment",
        'The string "--" is not allowed inside a comment',
        sc.at(end),
        "2.5",
      );
    sc.i = end + 3;
  }

  #pi(sc: Scanner) {
    const start = sc.i;
    sc.i += 2;
    const target = this.#name(sc, "a processing-instruction target", "2.6");
    if (target.toLowerCase() === "xml")
      throw new XmlError(
        "xml.reserved-pi-target",
        "The processing-instruction target xml is reserved; an XML declaration may only appear at the very start",
        sc.at(start),
        "2.6",
      );
    if (sc.starts("?>")) {
      sc.i += 2;
      return;
    }
    if (!sc.skipSpace())
      this.#syntax(sc, "Expected white space after the target", "2.6");
    const end = sc.text.indexOf("?>", sc.i);
    if (end === -1) {
      sc.i = start;
      this.#syntax(sc, "Unterminated processing instruction", "2.6");
    }
    sc.i = end + 2;
  }

  #quoted(sc: Scanner, what: string): string {
    const quote = sc.code();
    if (quote !== 0x22 && quote !== 0x27)
      this.#declSyntax(sc, `Expected a quoted ${what}`);
    const end = sc.text.indexOf(String.fromCharCode(quote), sc.i + 1);
    if (end === -1) this.#syntax(sc, `Unterminated ${what}`, "2.3");
    const value = sc.text.slice(sc.i + 1, end);
    sc.i = end + 1;
    return value;
  }

  #pubid(sc: Scanner) {
    const start = sc.i + 1;
    const value = this.#quoted(sc, "public identifier");
    for (let k = 0; k < value.length; k++)
      if (!isPubidChar(value.charCodeAt(k))) {
        sc.i = start + k;
        this.#syntax(sc, "Illegal character in a public identifier", "2.3");
      }
  }

  /** ExternalID (§4.2.2 [75]); returns false when none starts here. */
  #externalId(sc: Scanner, allowPublicOnly = false): boolean {
    if (sc.starts("SYSTEM")) {
      sc.i += 6;
      this.#requireSpace(sc, "Expected white space after SYSTEM");
      this.#quoted(sc, "system literal");
      return true;
    }
    if (sc.starts("PUBLIC")) {
      sc.i += 6;
      this.#requireSpace(sc, "Expected white space after PUBLIC");
      this.#pubid(sc);
      const save = sc.i;
      const hadSpace = sc.skipSpace();
      if (allowPublicOnly && (sc.code() === 0x3e || !hadSpace)) {
        sc.i = save;
        return true;
      }
      if (!hadSpace)
        this.#declSyntax(sc, "Expected white space before the system literal");
      this.#quoted(sc, "system literal");
      return true;
    }
    return false;
  }

  #doctype(sc: Scanner): string {
    sc.i += 9;
    this.#requireSpace(sc, "Expected white space after <!DOCTYPE");
    const name = this.#name(sc, "the document type name", "2.8");
    const save = sc.i;
    if (sc.skipSpace() && (sc.starts("SYSTEM") || sc.starts("PUBLIC"))) {
      const start = sc.i;
      this.#externalId(sc);
      this.#externalSubset = true;
      this.#warn(
        "xml.external-subset-not-loaded",
        "The external DTD subset is never loaded",
        start,
        "5.1",
      );
    } else sc.i = save;
    sc.skipSpace();
    if (sc.code() === 0x5b) {
      sc.i++;
      this.#declarations(sc, true);
      if (sc.code() !== 0x5d)
        this.#syntax(sc, "Expected ] to close the internal subset", "2.8");
      sc.i++;
      sc.skipSpace();
    }
    if (sc.code() !== 0x3e)
      this.#syntax(
        sc,
        "Expected > to close the document type declaration",
        "2.8",
      );
    sc.i++;
    return name;
  }

  // ---- internal subset --------------------------------------------------

  /** intSubset (§2.8 [28b]); `top` scans the document, otherwise a PE's replacement text. */
  #declarations(sc: Scanner, top: boolean) {
    for (;;) {
      this.#step();
      sc.skipSpace();
      if (sc.eof) {
        if (top) this.#syntax(sc, "Unterminated internal subset", "2.8");
        return;
      }
      if (sc.code() === 0x5d && top) return;
      if (sc.code() === 0x25) this.#parameterEntityReference(sc);
      else if (sc.starts("<!--")) this.#comment(sc);
      else if (sc.starts("<?")) this.#pi(sc);
      else if (sc.starts("<!ELEMENT")) this.#elementDecl(sc);
      else if (sc.starts("<!ATTLIST")) this.#attlistDecl(sc);
      else if (sc.starts("<!ENTITY")) this.#entityDecl(sc);
      else if (sc.starts("<!NOTATION")) this.#notationDecl(sc);
      else if (sc.starts("<!["))
        this.#syntax(
          sc,
          "Conditional sections are only allowed in the external subset",
          "3.4",
        );
      else this.#syntax(sc, "Expected a markup declaration", "2.8");
    }
  }

  #parameterEntityReference(sc: Scanner) {
    const start = sc.i;
    sc.i++;
    const name = this.#name(sc, "a parameter-entity name", "4.1");
    if (sc.code() !== 0x3b)
      this.#syntax(sc, "Expected ; after the parameter-entity name", "4.1");
    sc.i++;
    const entity = this.#parameter.get(name);
    if (entity === undefined) {
      if (this.#mustDeclare)
        throw new XmlError(
          "xml.undefined-entity",
          `Parameter entity %${name}; is not declared`,
          sc.at(start),
          "4.1",
        );
      this.#parameterReference = true;
      this.#skipDeclarations = true;
      this.#warn(
        "xml.entity-not-expanded",
        `Parameter entity %${name}; is not declared here and was not expanded`,
        sc.at(start),
        "4.4.3",
      );
      return;
    }
    this.#parameterReference = true;
    if (entity.external) {
      this.#skipDeclarations = true;
      this.#warn(
        "xml.entity-not-expanded",
        `External parameter entity %${name}; is never loaded; later declarations are not processed (§5.1)`,
        sc.at(start),
        "4.4.3",
      );
      return;
    }
    this.#enter(`%${name}`, sc, start);
    this.#count(entity, sc, start);
    this.#declarations(new Scanner(entity.value ?? "", sc.at(start)), false);
    this.#active.delete(`%${name}`);
  }

  #enter(key: string, sc: Scanner, offset: number) {
    if (this.#active.has(key))
      throw new XmlError(
        "xml.recursive-entity",
        `Entity ${key.startsWith("%") ? key : `&${key}`}; refers to itself`,
        sc.at(offset),
        "4.1",
      );
    if (this.#active.size >= MAX_ENTITY_DEPTH)
      throw new XmlError(
        "xml.entity-expansion-limit",
        `Entities are nested more than ${MAX_ENTITY_DEPTH} levels deep`,
        sc.at(offset),
        "4.1",
      );
    this.#active.add(key);
  }

  #closeDecl(sc: Scanner) {
    sc.skipSpace();
    if (sc.code() !== 0x3e)
      this.#declSyntax(sc, "Expected > to close the declaration");
    sc.i++;
  }

  #elementDecl(sc: Scanner) {
    sc.i += 9;
    this.#requireSpace(sc, "Expected white space after <!ELEMENT");
    this.#name(sc, "an element type name", "3.2");
    this.#requireSpace(
      sc,
      "Expected white space before the content specification",
    );
    if (sc.starts("EMPTY")) sc.i += 5;
    else if (sc.starts("ANY")) sc.i += 3;
    else if (sc.code() === 0x28) {
      const save = sc.i;
      sc.i++;
      sc.skipSpace();
      if (sc.starts("#PCDATA")) {
        sc.i += 7;
        sc.skipSpace();
        if (sc.code() === 0x29) {
          sc.i++;
          if (sc.code() === 0x2a) sc.i++;
        } else {
          while (sc.code() === 0x7c) {
            sc.i++;
            sc.skipSpace();
            this.#name(sc, "an element type name", "3.2.2");
            sc.skipSpace();
          }
          if (!sc.starts(")*"))
            this.#declSyntax(
              sc,
              "Mixed content with element types must end with )*",
            );
          sc.i += 2;
        }
      } else {
        sc.i = save;
        this.#group(sc);
      }
    } else this.#declSyntax(sc, "Expected EMPTY, ANY, or a content model");
    this.#closeDecl(sc);
  }

  /** choice | seq (§3.2.1), followed by an optional occurrence indicator. */
  #group(sc: Scanner) {
    sc.i++;
    sc.skipSpace();
    this.#contentParticle(sc);
    sc.skipSpace();
    let separator = 0;
    while (sc.code() !== 0x29) {
      const code = sc.code();
      if (code !== 0x7c && code !== 0x2c)
        this.#declSyntax(sc, "Expected |, comma, or ) in a content model");
      if (separator && code !== separator)
        this.#declSyntax(sc, "Content model groups cannot mix | and comma");
      separator = code;
      sc.i++;
      sc.skipSpace();
      this.#contentParticle(sc);
      sc.skipSpace();
    }
    sc.i++;
    this.#occurrence(sc);
  }

  #contentParticle(sc: Scanner) {
    if (sc.code() === 0x28) this.#group(sc);
    else {
      this.#name(sc, "an element type name in the content model", "3.2.1");
      this.#occurrence(sc);
    }
  }

  #occurrence(sc: Scanner) {
    const code = sc.code();
    if (code === 0x3f || code === 0x2a || code === 0x2b) sc.i++;
  }

  #attlistDecl(sc: Scanner) {
    sc.i += 9;
    this.#requireSpace(sc, "Expected white space after <!ATTLIST");
    const element = this.#name(sc, "an element type name", "3.3");
    for (;;) {
      const hadSpace = sc.skipSpace();
      if (sc.code() === 0x3e) break;
      if (!hadSpace)
        this.#declSyntax(
          sc,
          "Expected white space before an attribute definition",
        );
      const name = this.#name(sc, "an attribute name", "3.3");
      this.#requireSpace(sc, "Expected white space after the attribute name");
      const type = this.#attType(sc);
      this.#requireSpace(sc, "Expected white space after the attribute type");
      let value: string | undefined;
      if (sc.starts("#REQUIRED")) sc.i += 9;
      else if (sc.starts("#IMPLIED")) sc.i += 8;
      else {
        if (sc.starts("#FIXED")) {
          sc.i += 6;
          this.#requireSpace(sc, "Expected white space after #FIXED");
        }
        value = this.#attValue(sc);
      }
      if (this.#skipDeclarations) continue;
      let types = this.#types.get(element);
      if (types === undefined) this.#types.set(element, (types = new Map()));
      if (types.has(name)) continue;
      types.set(name, type);
      if (value !== undefined) {
        let defaults = this.#defaults.get(element);
        if (defaults === undefined)
          this.#defaults.set(element, (defaults = new Map()));
        defaults.set(name, { type, value: normalizeTyped(value, type) });
      }
    }
    sc.i++;
  }

  #attType(sc: Scanner): string {
    for (const keyword of [
      "CDATA",
      "IDREFS",
      "IDREF",
      "ID",
      "ENTITIES",
      "ENTITY",
      "NMTOKENS",
      "NMTOKEN",
    ]) {
      if (
        sc.starts(keyword) &&
        !isNameChar(sc.codePoint(sc.i + keyword.length))
      ) {
        sc.i += keyword.length;
        return keyword;
      }
    }
    let notation = false;
    if (sc.starts("NOTATION")) {
      sc.i += 8;
      this.#requireSpace(sc, "Expected white space after NOTATION");
      notation = true;
    }
    if (sc.code() !== 0x28) this.#declSyntax(sc, "Expected an attribute type");
    sc.i++;
    for (;;) {
      sc.skipSpace();
      if (notation) this.#name(sc, "a notation name", "3.3.1");
      else this.#nmtoken(sc);
      sc.skipSpace();
      if (sc.code() === 0x29) break;
      if (sc.code() !== 0x7c)
        this.#declSyntax(sc, "Expected | or ) in an enumeration");
      sc.i++;
    }
    sc.i++;
    return notation ? "NOTATION" : "ENUMERATION";
  }

  #entityDecl(sc: Scanner) {
    sc.i += 8;
    this.#requireSpace(sc, "Expected white space after <!ENTITY");
    let parameter = false;
    if (sc.code() === 0x25) {
      sc.i++;
      if (!sc.skipSpace())
        this.#syntax(
          sc,
          "Expected white space after % in a parameter-entity declaration",
          "4.2",
        );
      parameter = true;
    }
    const name = this.#name(sc, "an entity name", "4.2");
    this.#requireSpace(sc, "Expected white space after the entity name");
    const entity: Entity = { name, external: false, unparsed: false };
    if (sc.code() === 0x22 || sc.code() === 0x27)
      entity.value = this.#entityValue(sc);
    else if (this.#externalId(sc)) {
      entity.external = true;
      const save = sc.i;
      if (sc.skipSpace() && sc.starts("NDATA")) {
        if (parameter)
          this.#syntax(
            sc,
            "Parameter entities cannot be unparsed (NDATA)",
            "4.2.2",
          );
        sc.i += 5;
        this.#requireSpace(sc, "Expected white space after NDATA");
        this.#name(sc, "a notation name", "4.2.2");
        entity.unparsed = true;
      } else sc.i = save;
    } else
      this.#declSyntax(sc, "Expected an entity value or external identifier");
    this.#closeDecl(sc);
    if (this.#skipDeclarations) return;
    const table = parameter ? this.#parameter : this.#general;
    if (!table.has(name) && !(parameter === false && name in PREDEFINED))
      table.set(name, entity);
  }

  /** EntityValue (§2.3 [9]): character references expanded, entity references bypassed. */
  #entityValue(sc: Scanner): string {
    const quote = sc.code();
    sc.i++;
    let out = "";
    for (;;) {
      if (sc.eof) this.#syntax(sc, "Unterminated entity value", "2.3");
      const code = sc.code();
      if (code === quote) break;
      if (code === 0x25)
        throw new XmlError(
          "xml.pe-in-internal-subset",
          "Parameter-entity references may not occur inside markup declarations in the internal subset",
          sc.at(),
          "2.8",
        );
      if (code === 0x26) {
        if (sc.code(sc.i + 1) === 0x23) out += this.#charRef(sc);
        else {
          const start = sc.i;
          sc.i++;
          this.#name(sc, "an entity name after &", "4.1");
          if (sc.code() !== 0x3b)
            this.#syntax(sc, "Expected ; after the entity name", "4.1");
          sc.i++;
          out += sc.text.slice(start, sc.i);
        }
        continue;
      }
      out += sc.text[sc.i];
      sc.i++;
    }
    sc.i++;
    return out;
  }

  #notationDecl(sc: Scanner) {
    sc.i += 10;
    this.#requireSpace(sc, "Expected white space after <!NOTATION");
    this.#name(sc, "a notation name", "4.7");
    this.#requireSpace(sc, "Expected white space after the notation name");
    if (!this.#externalId(sc, true))
      this.#declSyntax(sc, "Expected SYSTEM or PUBLIC");
    this.#closeDecl(sc);
  }

  // ---- references ------------------------------------------------------

  /** CharRef (§4.1 [66]); the scanner is at "&#". */
  #charRef(sc: Scanner): string {
    const start = sc.i;
    sc.i += 2;
    let hex = false;
    if (sc.code() === 0x78) {
      hex = true;
      sc.i++;
    }
    const digitsStart = sc.i;
    while (!sc.eof && (hex ? /[0-9a-fA-F]/ : /[0-9]/).test(sc.text[sc.i] ?? ""))
      sc.i++;
    if (sc.i === digitsStart || sc.code() !== 0x3b) {
      sc.i = start;
      this.#syntax(sc, "Malformed character reference", "4.1");
    }
    const digits = sc.text.slice(digitsStart, sc.i);
    sc.i++;
    const significant = digits.replace(/^0+(?=.)/, "");
    const cp =
      significant.length > 8 ? -1 : parseInt(significant, hex ? 16 : 10);
    if (!isChar(cp))
      throw new XmlError(
        "xml.invalid-character-reference",
        `Character reference &#${hex ? "x" : ""}${digits}; is not a legal XML character`,
        sc.at(start),
        "4.1",
      );
    return String.fromCodePoint(cp);
  }

  /** Reads `&name;` at the scanner; returns the name. */
  #entityRefName(sc: Scanner): string {
    sc.i++;
    const name = this.#name(sc, "an entity name after &", "4.1");
    if (sc.code() !== 0x3b)
      this.#syntax(sc, "Expected ; after the entity name", "4.1");
    sc.i++;
    return name;
  }

  #undeclared(name: string, sc: Scanner, offset: number): void {
    if (this.#mustDeclare)
      throw new XmlError(
        "xml.undefined-entity",
        `Entity &${name}; is not declared`,
        sc.at(offset),
        "4.1",
      );
    this.#warn(
      "xml.entity-not-expanded",
      `Entity &${name}; is not declared in the internal subset and was not expanded`,
      sc.at(offset),
      "4.4.3",
    );
  }

  /** AttValue (§3.1 [10]) normalized as CDATA (§3.3.3). */
  #attValue(sc: Scanner): string {
    const quote = sc.code();
    if (quote !== 0x22 && quote !== 0x27)
      this.#declSyntax(sc, "Expected a quoted attribute value");
    sc.i++;
    let out = "";
    for (;;) {
      if (sc.eof) this.#syntax(sc, "Unterminated attribute value", "3.1");
      const code = sc.code();
      if (code === quote) break;
      out += this.#attChar(sc, code);
    }
    sc.i++;
    return out;
  }

  #attChar(sc: Scanner, code: number): string {
    if (code === 0x3c)
      throw new XmlError(
        "xml.lt-in-attribute",
        "< is not allowed in attribute values",
        sc.at(),
        "3.1",
      );
    if (code === 0x26) {
      if (sc.code(sc.i + 1) === 0x23) return this.#charRef(sc);
      const start = sc.i;
      const name = this.#entityRefName(sc);
      const predefined = PREDEFINED[name];
      if (predefined !== undefined) return predefined;
      const entity = this.#general.get(name);
      if (entity === undefined) {
        this.#undeclared(name, sc, start);
        return "";
      }
      if (entity.unparsed)
        throw new XmlError(
          "xml.unparsed-entity-reference",
          `Unparsed entity &${name}; cannot be referenced`,
          sc.at(start),
          "4.1",
        );
      if (entity.external)
        throw new XmlError(
          "xml.external-entity-in-attribute",
          `External entity &${name}; cannot be referenced in an attribute value`,
          sc.at(start),
          "3.1",
        );
      this.#enter(name, sc, start);
      this.#count(entity, sc, start);
      const sub = new Scanner(entity.value ?? "", sc.at(start));
      let out = "";
      while (!sub.eof) out += this.#attChar(sub, sub.code());
      this.#active.delete(name);
      return out;
    }
    sc.i++;
    return isSpace(code) ? " " : String.fromCharCode(code);
  }

  // ---- elements --------------------------------------------------------

  #element(sc: Scanner, depth: number): XmlElement {
    this.#step();
    const limit = Math.min(this.#settings.maxDepth, MAX_ELEMENT_DEPTH);
    if (depth > limit)
      throw new XmlError(
        "xml.max-depth-exceeded",
        limit < this.#settings.maxDepth
          ? `Element nesting exceeds the supported maximum (${MAX_ELEMENT_DEPTH})`
          : `Element nesting exceeds maxDepth (${limit})`,
        sc.at(),
        "3",
      );
    const start = sc.i;
    sc.i++;
    const name = this.#name(sc, "an element name", "3.1");
    const attributes: Record<string, string> = Object.create(null) as Record<
      string,
      string
    >;
    const types = this.#types.get(name);
    for (;;) {
      const hadSpace = sc.skipSpace();
      const code = sc.code();
      if (code === 0x3e || (code === 0x2f && sc.code(sc.i + 1) === 0x3e)) break;
      if (sc.eof) this.#unclosed(sc, name, start);
      if (!hadSpace)
        this.#syntax(
          sc,
          "Expected white space, > or /> in the start tag",
          "3.1",
        );
      const attrStart = sc.i;
      const attr = this.#name(sc, "an attribute name", "3.1");
      sc.skipSpace();
      if (sc.code() !== 0x3d)
        this.#syntax(sc, `Expected = after attribute ${attr}`, "3.1");
      sc.i++;
      sc.skipSpace();
      if (sc.code() !== 0x22 && sc.code() !== 0x27)
        this.#syntax(sc, "Attribute values must be quoted", "3.1");
      const value = this.#attValue(sc);
      if (Object.hasOwn(attributes, attr))
        throw new XmlError(
          "xml.duplicate-attribute",
          `Attribute ${attr} is specified more than once`,
          sc.at(attrStart),
          "3.1",
        );
      const type = types?.get(attr);
      attributes[attr] =
        type === undefined ? value : normalizeTyped(value, type);
    }
    for (const [attr, def] of this.#defaults.get(name) ?? [])
      if (!Object.hasOwn(attributes, attr) && def.value !== undefined)
        attributes[attr] = def.value;
    const element: XmlElement = {
      name,
      attributes: { ...attributes },
      children: [],
    };
    if (sc.code() === 0x2f) {
      sc.i += 2;
      return element;
    }
    sc.i++;
    this.#content(sc, element.children, depth);
    if (sc.eof) this.#unclosed(sc, name, start);
    const endStart = sc.i;
    sc.i += 2;
    const endName = this.#name(sc, "an element name in the end tag", "3.1");
    if (endName !== name)
      throw new XmlError(
        "xml.mismatched-tag",
        `End tag </${endName}> does not match start tag <${name}>`,
        sc.at(endStart),
        "3",
      );
    sc.skipSpace();
    if (sc.code() !== 0x3e)
      this.#syntax(sc, "Expected > to close the end tag", "3.1");
    sc.i++;
    return element;
  }

  #unclosed(sc: Scanner, name: string, start: number): never {
    if (sc.origin !== undefined)
      throw new XmlError(
        "xml.unbalanced-entity",
        `Element <${name}> starts in an entity's replacement text but does not end there`,
        sc.origin,
        "4.3.2",
      );
    throw new XmlError(
      "xml.unclosed-element",
      `Element <${name}> is not closed`,
      start,
      "3",
    );
  }

  /** content (§3.1 [43]) until "</" or the end of the scanner. */
  #content(sc: Scanner, children: (XmlElement | string)[], depth: number) {
    const text = (value: string) => {
      if (!value) return;
      const last = children.length - 1;
      if (typeof children[last] === "string") children[last] += value;
      else children.push(value);
    };
    for (;;) {
      if (sc.eof) return;
      const code = sc.code();
      if (code === 0x3c) {
        if (sc.code(sc.i + 1) === 0x2f) return;
        if (sc.starts("<!--")) this.#comment(sc);
        else if (sc.starts("<![CDATA[")) {
          const end = sc.text.indexOf("]]>", sc.i + 9);
          if (end === -1) this.#syntax(sc, "Unterminated CDATA section", "2.7");
          text(sc.text.slice(sc.i + 9, end));
          sc.i = end + 3;
        } else if (sc.starts("<?")) this.#pi(sc);
        else if (isNameStart(sc.codePoint(sc.i + 1)))
          children.push(this.#element(sc, depth + 1));
        else
          this.#syntax(
            sc,
            "Expected an element, comment, CDATA section, or processing instruction after <",
            "3.1",
          );
      } else if (code === 0x26) {
        if (sc.code(sc.i + 1) === 0x23) {
          text(this.#charRef(sc));
          continue;
        }
        const start = sc.i;
        const name = this.#entityRefName(sc);
        const predefined = PREDEFINED[name];
        if (predefined !== undefined) {
          text(predefined);
          continue;
        }
        const entity = this.#general.get(name);
        if (entity === undefined) {
          this.#undeclared(name, sc, start);
          continue;
        }
        if (entity.unparsed)
          throw new XmlError(
            "xml.unparsed-entity-reference",
            `Unparsed entity &${name}; cannot be referenced`,
            sc.at(start),
            "4.1",
          );
        if (entity.external) {
          this.#warn(
            "xml.entity-not-expanded",
            `External entity &${name}; is never loaded`,
            sc.at(start),
            "4.4.3",
          );
          continue;
        }
        this.#enter(name, sc, start);
        this.#count(entity, sc, start);
        const sub = new Scanner(entity.value ?? "", sc.at(start));
        this.#content(sub, children, depth);
        if (!sub.eof)
          throw new XmlError(
            "xml.unbalanced-entity",
            `The replacement text of &${name}; ends an element it did not start`,
            sc.at(start),
            "4.3.2",
          );
        this.#active.delete(name);
      } else {
        let end = sc.i;
        while (end < sc.text.length) {
          const c = sc.text.charCodeAt(end);
          if (c === 0x3c || c === 0x26) break;
          end++;
        }
        const chunk = sc.text.slice(sc.i, end);
        const cdataEnd = chunk.indexOf("]]>");
        if (cdataEnd !== -1)
          throw new XmlError(
            "xml.cdata-end-in-text",
            'The string "]]>" is not allowed in character data',
            sc.at(sc.i + cdataEnd),
            "2.4",
          );
        text(chunk);
        sc.i = end;
      }
    }
  }
}

/** §3.3.3: values of declared non-CDATA attributes are trimmed and space runs collapsed. */
function normalizeTyped(value: string, type: string): string {
  return type === "CDATA"
    ? value
    : value.replace(/ +/g, " ").replace(/^ | $/g, "");
}
