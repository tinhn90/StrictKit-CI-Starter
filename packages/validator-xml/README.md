# @strictkit/validator-xml

Strict well-formedness validator for
[XML 1.0 (Fifth Edition)](https://www.w3.org/TR/2008/REC-xml-20081126/),
built on `@strictkit/core`. No runtime dependencies besides Core. ESM
only.

```ts
import { xmlValidator } from "@strictkit/validator-xml";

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
  `MAX_ENTITY_EXPANSIONS`, `MAX_EXPANDED_CHARACTERS`.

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
`MAX_ENTITY_EXPANSIONS` expansions or `MAX_EXPANDED_CHARACTERS`
characters, recursion is an error, and `maxDepth` bounds element
nesting.

## Implementation

A project-owned, non-validating checker. The candidate adapter, saxes,
does not parse the internal DTD subset and mismatched 383 of the 1259
W3C suite tests used here.

## Evidence

`pnpm test:conformance` runs against the built package export:

- project-owned fixtures in `conformance/xml/manifest.json` (valid,
  edge, invalid, adversarial) with exact expected codes;
- the W3C XML Conformance Test Suite xmlts20130923, the 1259 tests that
  apply to a non-validating XML 1.0 Fifth Edition processor without
  external entities (`conformance/xml/vendor/xmlts/tests.json`):
  not-wf=863 rejected, valid=269 and invalid=127 accepted. Deviations:
  none. Only acceptance and rejection are compared, not the error kind
  or the canonical output.
