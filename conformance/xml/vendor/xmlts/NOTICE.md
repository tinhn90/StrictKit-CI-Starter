# W3C XML Conformance Test Suite (subset)

Source: W3C XML Conformance Test Suite, release xmlts20130923
(<https://www.w3.org/XML/Test/>), downloaded once and vendored here.
Only the files of the 1642 tests listed in `tests.json` are kept, with
their original paths under `xmlconf/`.

The suite is a compilation of contributions, each under its original
notice: Sun Microsystems (`sun/`), James Clark (`xmltest/`), Fuji Xerox
(`japanese/`), NIST/OASIS (`oasis/`), IBM (`ibm/`), and the University
of Edinburgh (`eduni/`), compiled by OASIS and W3C. It is distributed
under the W3C test suite licenses
(<https://www.w3.org/copyright/test-suites-licence-2023/>). The test
files are unmodified.

`tests.json` is generated from the suite's catalog files and holds, per
test, its `ID`, `TYPE`, `URI` (as `file`), `SECTIONS`, and description.
`deviations.json` lists tests whose expected outcome this project does
not meet, keyed by test ID, with a reason each.
