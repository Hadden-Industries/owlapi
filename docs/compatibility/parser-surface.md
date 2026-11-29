# OWLAPI parser and format surface

Look up a format in the table to find its Java parser or factory, JavaScript capability ID and v1 status.
For ambiguous input, see [RDF filename hints](#rdf-filename-hints) or [KRSS dialect selection](#krss-dialect-selection).

Supply a `documentIRI` when RDF/XML contains relative IRIs and the document does not declare an applicable `xml:base`.
Multiline RDF/XML can be recognized without a format or filename hint, so the parser reports the missing base at the RDF/XML load boundary.
For replayable input, including the streaming behavior of each syntax, see [load and save UTF-8 bytes](../../README.md#load-and-save-utf-8-bytes).

## Parser and factory reference

The table names the parser and factory classes in the API inventory originally taken at `d7e997a53b470e32700de89cc610d9daf01ea769`.
The [current differential report](../performance/java-js-comparison/index.html) compares the selected public operations with the released OWLAPI 5.5.1 distribution.

| OWLAPI identity                                                               | owlapi-js capability         | v1 status                                 |
| ----------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------- |
| `OWLFunctionalSyntaxOWLParser` / `FunctionalSyntaxDocumentFormatFactory`      | `parser.functional`          | `REQUIRED_V1`; Phase 2 `COMPLETE`         |
| `ManchesterOWLSyntaxOntologyParser` / `ManchesterSyntaxDocumentFormatFactory` | `parser.manchester`          | `REQUIRED_V1`; Phase 3 `COMPLETE`         |
| `OWLXMLParser` / `OWLXMLDocumentFormatFactory`                                | `parser.owlxml`              | `REQUIRED_V1`; Phase 4 `COMPLETE`         |
| `DLSyntaxOWLParser` / `DLSyntaxDocumentFormatFactory`                         | `parser.dl`                  | `REQUIRED_V1`; Phase 10 `COMPLETE`        |
| `KRSS2OWLParser` / `KRSS2DocumentFormatFactory`                               | `parser.krss2`               | `REQUIRED_V1`; Phase 11 `COMPLETE`        |
| `KRSSOWLParser` / `KRSSDocumentFormatFactory`                                 | `parser.krss1`               | `REQUIRED_V1`; Phase 17 `COMPLETE`        |
| RDF/XML parser/factories                                                      | `parser.rdfxml`              | `DELEGATED`; Phase 6 `COMPLETE`           |
| Turtle/Rio Turtle factories                                                   | `parser.turtle`              | `DELEGATED`; Phase 9 `COMPLETE` via N3.js |
| Rio TriG                                                                      | `parser.trig`                | `DELEGATED` to N3.js                      |
| Rio N-Triples                                                                 | `parser.ntriples`            | `DELEGATED` to N3.js                      |
| Rio N-Quads                                                                   | `parser.nquads`              | `DELEGATED` to N3.js                      |
| Rio JSON-LD                                                                   | `parser.jsonld`              | `DELEGATED` to jsonld.js                  |
| Rio N3                                                                        | `parser.n3-language`         | `DEFERRED`                                |
| OBO/OBO 1.2                                                                   | `parser.obo`                 | `UNSUPPORTED_BY_DESIGN` for v1            |
| RDFa, RDF/JSON, TriX, Binary RDF, HDT                                         | corresponding matrix entries | deferred or unsupported as classified     |

## DL namespaces and numeric tokens

The Phase 10 DL parser implements the characterized OWLAPI 5.5.1 DL grammar directly to structural objects.
Because the syntax has no ontology header, a supplied document IRI defines its entity namespace and anonymous loads receive isolated per-load namespaces.
The pinned Java whole-document differential uses only productions reachable through that entry point.

Focused project tests also preserve inventoried assertion, inverse-property and numeric-data productions that the Java dispatcher can misroute, accept ordinary terminal whitespace and attached property colons, and retain unmatched general subclass axioms rather than silently dropping them.
These controlled corrections are recorded in the Phase 10 provenance research and lesson record; the shared oracle fixture itself has no expected structural difference.

The 2026-10-01 source-preservation correction retains each accepted integer or double token's exact lexical string in every parsing mode, including leading/trailing zeros and integers beyond JavaScript's safe range.
Cardinality normalization and the existing numeric token grammar are unchanged; datatype assessment remains separate from parsing.

## RDF filename hints

Distinct format descriptors are retained even when one dependency implements several formats.
Phase 9 registers only exact `text/turtle`; N-Triples, N-Quads, TriG, and the broader N3 language remain unsupported until their separate governed scopes say otherwise.
`.owl` is only a filename hint and never decides OWL/XML vs RDF/XML.

## KRSS dialect selection

Phase 17 implements original KRSS through its own descriptor and adapter over the bounded KRSS-family core.
Shared top-level syntax stays ambiguous: generic `.krss` selects the narrower KRSS1 dialect first, exact `.krss2` selects KRSS2, and definite KRSS2-only vocabulary excludes KRSS1.

The finite Java-oracle inventory records five controlled corrections: discarded ABox axioms, unreachable integer cardinalities, malformed bare-name bases, singleton Boolean objects outside the OWL 2 structural invariant, and explicit rejection of unsupported right-identity clauses.

The 2026-10-01 decision supersedes earlier no-effect acceptance: well-formed KRSS1 `:right-identity` fails with `UNSUPPORTED_CONSTRUCT` in every mode; malformed local clauses retain syntax errors.
Full-IRI rejection and KRSS2's ordered identity chains remain unchanged.
No KRSS1 path called the pre-cutover KRSS2 parser, which Phase 18 subsequently deleted.
