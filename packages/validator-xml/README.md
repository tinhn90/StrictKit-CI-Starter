# @strictly-validator-kit/validator-xml

Strict well-formedness validator for
[XML 1.0 (Fifth Edition)](https://www.w3.org/TR/2008/REC-xml-20081126/),
built on `@strictly-validator-kit/core`. No runtime dependencies besides Core. ESM
only.

```ts
import { xmlValidator } from "@strictly-validator-kit/validator-xml";

(await xmlValidator.validate("<a><b/></a>")).valid; // true
(await xmlValidator.validate("<a></b>")).errors[0]?.code; // "xml.mismatched-tag"
```

## Exports

- `xmlValidator` (id `xml`): the input must be a well-formed XML 1.0
  document. On success `data` is
  `{ version, encoding?, standalone?, doctype?, root }`; an element is
  `{ name, attributes, children }` and a child is an element or a text
  string. Entities are expanded, attribute values normalized (§3.3.3),
  and attribute defaults from the internal subset applied. CDATA
  sections are merged into text; comments and processing instructions
  are dropped.
- `decodeXml(bytes)`: encoding detection and decoding (§4.3.3).
- `xmlStandard`, `xmlImplementationCoverage`, `XML_ISSUE_CODES`,
  `MAX_ENTITY_EXPANSIONS`, `MAX_EXPANDED_CHARACTERS`, `MAX_ENTITY_DEPTH`,
  `MAX_ELEMENT_DEPTH`.

## Issue codes

Errors (processing stops at the first one, §1.2): `xml.invalid-encoding`,
`xml.invalid-character`, `xml.invalid-character-reference`,
`xml.syntax-error`, `xml.invalid-xml-declaration`,
`xml.reserved-pi-target`, `xml.invalid-comment`,
`xml.cdata-end-in-text`, `xml.missing-root`, `xml.content-after-root`,
`xml.mismatched-tag`, `xml.unclosed-element`,
`xml.duplicate-attribute`, `xml.lt-in-attribute`,
`xml.undefined-entity`, `xml.unparsed-entity-reference`,
`xml.external-entity-in-attribute`, `xml.recursive-entity`,
`xml.unbalanced-entity`, `xml.pe-in-internal-subset`,
`xml.entity-expansion-limit`, `xml.max-depth-exceeded`, plus Core
`core.input-too-large`, `core.aborted`, `core.timeout`.

Warnings (input stays valid): `xml.external-subset-not-loaded` and
`xml.entity-not-expanded` for external entities, which are never
loaded, and for undeclared entities when the document has an external
subset or parameter-entity references (then §4.1 makes declaration a
validity constraint, not a well-formedness one).

## Security

External entities, external parameter entities, and external DTD
subsets are never read (no XXE). Entity expansion is capped at
`MAX_ENTITY_EXPANSIONS` expansions, `MAX_EXPANDED_CHARACTERS`
characters, or `MAX_ENTITY_DEPTH` (64) entities nested inside one
another; recursion is an error. `maxDepth` bounds element nesting and is
clamped to `MAX_ELEMENT_DEPTH` (1000) because the parser recurses per
element. A call-stack overflow is still reported as
`xml.max-depth-exceeded`: `validate()` never throws on resource
exhaustion.

## Implementation

A project-owned, non-validating checker. The candidate adapter, saxes,
does not parse the internal DTD subset and mismatched 383 of the 1259
W3C suite tests used here.

## Evidence

`pnpm test:conformance` runs against the built package export:

- project-owned fixtures in `conformance/xml/manifest.json` (valid,
  edge, invalid, adversarial) with exact expected codes;
- the W3C XML Conformance Test Suite xmlts20130923, the 1642 tests that
  apply to a non-validating XML 1.0 Fifth Edition processor without
  external entities (`conformance/xml/vendor/xmlts/tests.json`):
  not-wf=924 rejected, valid=579 and invalid=139 accepted (including
  the 383 `XML1.0-errata4e` Fifth Edition tests). Deviations:
  none. Only acceptance and rejection are compared, not the error kind
  or the canonical output.
