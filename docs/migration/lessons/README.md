# Lesson records

These records describe individual parser migrations at their original source revisions.
For current Java comparisons, use the [shared-harness report](../../performance/owlapi-performance-and-compatibility.html).
For the independent JavaScript parser controls, see the [regression measurement protocol](../../performance/performance-report-maintenance.md#run-a-parser-control).

Create one evidence-oriented record for each completed major ingestion migration.
Every material finding needs a stable ID, one or more applicability tags, exactly one primary disposition, evidence, and an institutionalization link.

Allowed applicability tags: `API_COMPATIBILITY`, `COMPATIBILITY`, `CROSS_CUTTING`, `OWL_NATIVE`, `TEXTUAL_PARSER`, `XML`, `RDF_ADAPTER`, `RDF_MAPPING`, `SECURITY`, `PERFORMANCE`, `TESTING`, `PROVENANCE`, and `SYNTAX_LOCAL`.

Allowed primary dispositions: `NO_CHANGE`, `PLAYBOOK_UPDATE`, `TEST_OR_FITNESS_UPDATE`, `LOCAL_PHASE_FOLLOW_UP`, and `PROPOSED_NORMATIVE_CHANGE`.

## Completed records

- [Phase 2: Functional Syntax](001-functional-syntax.md)
- [Phase 3: Manchester Syntax](002-manchester-syntax.md)
- [Phase 4: OWL/XML](003-owlxml.md)
- [Phase 5: canonical RDF ingestion and RDF-to-OWL](004-rdf-to-owl.md)
- [Phase 6: RDF/XML and first-real-adapter hardening](005-rdfxml.md)
- [Phase 7: early development-app integration](https://github.com/Hadden-Industries/webvowl/blob/f7372f9b8b93a2bf337fe0125fec8fd7e3454143/docs/owlapi-js/migration/lessons/006-development-integration.md)
- [Phase 8: production WebVOWL cutover](https://github.com/Hadden-Industries/webvowl/blob/f7372f9b8b93a2bf337fe0125fec8fd7e3454143/docs/owlapi-js/migration/lessons/007-production-cutover.md)
- [Phase 9: private N3.js adapter foundation and strict Turtle](008-turtle.md)
- [Phase 10: DL Syntax](009-dl-syntax.md)
- [Phase 11: KRSS family](010-krss-family.md)
- [Phase 12: N-Triples](011-ntriples.md)
- [Phase 13: N-Quads](012-nquads.md)
- [Phase 14: TriG](013-trig.md)
- [Phase 15: JSON-LD](014-jsonld.md)
- [Phase 16: shared OWL-to-RDF](015-owl-to-rdf.md)
- [Phase 17: original KRSS / KRSS1](016-krss1.md)
- [Phase 18: physical legacy deletion](017-legacy-deletion.md)
