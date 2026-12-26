# Fewer runtime dependencies, starting with a first-party RDF/XML parser

**Delivered as of 26 December 2026.**
Slices 016–024 replaced runtime providers for RDF, language tags, decoding and IRIs.
The XML follow-up removed the last runtime dependency.
[package.json](../../package.json) · `b996068e` · [Implementation inventory](implementation-inventory.md)

[Previous follow-on plan](2026-12-07-rdfxml-memory-for-speed-and-dependency-patches.md) · [RDF/XML delivery decision](../adr/0016-rdfxml-performance-delivery.md) · [Dependency governance](../dependency-governance.json)

## Status on 8 December 2026

The owner asked on 8 December 2026 to keep looking through third-party code for faster ontology loading, allowing other dependencies or rewritten modules, and to reduce the package's runtime dependencies.
This plan records the inventory, the decisions taken under that direction and the slices in order.
SLICE-016 is implemented: the production closure fell from 47 to 38 package locations, and `npm audit --omit=dev` counts 39 packages instead of 48 with no vulnerabilities.
SLICE-017 is implemented: `rdfxml-streaming-parser` is now a development dependency, the production closure fell from 38 to 27 package locations, and `npm audit --omit=dev` counts 28 packages with no vulnerabilities.
SLICE-018 is implemented: `bcp-47` and its local patch left the package, the production closure fell from 27 to 23 package locations, and `npm audit --omit=dev` counts 24 packages with no vulnerabilities.
SLICE-019 is implemented: `iconv-lite` left the runtime, the production closure fell from 23 to 21 package locations, and `npm audit --omit=dev` counts 22 packages with no vulnerabilities.
SLICE-020 is implemented: `lzma-native` left the package and the consumer floor rose to Node 22.2.0; the production closure fell from 21 to 15 package locations, and `npm audit --omit=dev` counts 16 packages with no vulnerabilities.
SLICE-021 is implemented: first-party code parses Turtle, TriG, N-Triples and N-Quads, and `n3` remains a runtime dependency only as the Turtle writer, so the production closure is unchanged.
SLICE-022 is implemented: a first-party Turtle writer replaced N3.js's and `n3` is now a development dependency; the production closure fell from 15 to 4 package locations, and `npm audit --omit=dev` counts 5 packages with no vulnerabilities.
SLICE-023 is implemented: first-party code creates RDF/JS terms and datasets, and `@rdfjs/data-model` and `@rdfjs/dataset` are now development dependencies; the production closure fell from 4 to 2 package locations, and `npm audit --omit=dev` counts 3 packages with no vulnerabilities.
SLICE-024 is implemented: first-party code checks IRIs, and `@hyperjump/uri` is now a development dependency; the production closure fell from 2 to 1 package location, and `npm audit --omit=dev` counts 2 packages with no vulnerabilities.
The [XML follow-up](2026-12-09-first-party-xml-parsing.md) subsequently retired the remaining runtime dependency.

## Inventory at `b3f00ac3`

The package declares 10 runtime dependencies, and `npm ls --omit=dev` resolves 47 package locations.
The table counts the locations that leave a production install when one dependency alone is removed; shared polyfills leave only when every user goes.

| Dependency                   | Used by                                                                                | Exclusive locations | Share of load samples |
| ---------------------------- | -------------------------------------------------------------------------------------- | ------------------- | --------------------- |
| `rdfxml-streaming-parser`    | RDF/XML adapter                                                                        | 11                  | 22.2%                 |
| `jsonld`                     | the JSON-LD provider build, one browser test and one reference tool; not the runtime   | 9                   | 0%                    |
| `lzma-native`                | `.xz` input decoding and ZIP CRC-32                                                    | 6                   | 0%                    |
| `bcp-47` (patched)           | language-tag well-formedness                                                           | 4                   | below 0.3%            |
| `iconv-lite`                 | JSON-LD response decoding in UTF-8, UTF-16 and UTF-32                                  | 2                   | 0%                    |
| `n3`                         | Turtle-family parsing and Turtle writing                                               | 2                   | 0.7%                  |
| `@hyperjump/uri`             | IRI checks in formats, profiles and writers                                            | 1                   | small                 |
| `@rdfjs/data-model`          | RDF/JS term factory                                                                    | 1                   | 0.3%                  |
| `@rdfjs/dataset`             | RDF/JS dataset factory                                                                 | 1                   | small                 |
| `@xmldom/xmldom`             | string-source XML and XML literal validation                                           | 1                   | small                 |

`n3` and `rdfxml-streaming-parser` together hold the 9 shared `readable-stream`, `buffer` and `events` polyfill locations.

The load shares come from a CPU profile of 24 in-process loads of the UO Extended closure at `b3f00ac3`.
The input is tokenized twice: the first-party preparation pass (`internal/parsing/rdfxml` 10.9% with `internal/parsing/xml` 2.4%) prepares text that `@rubensworks/saxes` (16.1%) tokenizes again for `rdfxml-streaming-parser` (5.6%).
The translator (14.4%), model (11.2%) and compact graph (10.7%) are first-party and were the subject of the previous plan.

## Decisions

### DEC-018 — Ship the bundled JSON-LD provider without the `jsonld` runtime dependency

The runtime imports only `internal/parsing/jsonld/provider/jsonld.js`, which inlines its seven packages and retains their notices.
`jsonld` becomes a development dependency of the provider build, its browser test and the reference tooling, and its governance record leaves the runtime list.

### DEC-019 — Parse RDF/XML with a first-party grammar driven by the preparation tokens

The RDF/XML syntax grammar of the W3C recommendation is implemented once, over the token stream that preparation already produces, and emits terms directly into the compact graph.
It keeps the adapter's contract: the 166 cases of the pinned W3C RDF 1.1 RDF/XML suite, the Java structural differential, source locations, resource limits, cancellation, XML literal canonicalization and the existing error classes.
The implementation is written from the recommendation, not adapted from `rdfxml-streaming-parser`, so it is project-original code.
It retires `rdfxml-streaming-parser`, `@rubensworks/saxes` and their nine exclusive dependencies, and the memoized parser subclass with them.

### DEC-020 — Check BCP 47 well-formedness with a first-party RFC 5646 parser

The language-tag check uses only well-formedness and normalization, which RFC 5646's grammar defines completely; the local performance patch for `bcp-47` then leaves with the dependency.

### DEC-021 — Decode JSON-LD responses without `iconv-lite`

Node's string decoder covers UTF-8 and UTF-16LE; short first-party decoders cover UTF-16BE and UTF-32, which it lacks.
Byte-order-mark removal and replacement characters keep their current behavior.

This decision first named `TextDecoder`.
That was superseded because `TextDecoder` replaces unpaired UTF-16 surrogates and an odd final byte with U+FFFD, whereas `iconv-lite` keeps the surrogates and drops the byte; `iconv-lite` itself decodes UTF-8 and UTF-16LE with Node's string decoder.

### DEC-022 — Decode XZ with first-party code and checksum ZIP entries with `zlib.crc32`

The owner decided on 8 December 2026 to remove `lzma-native` and raise the Node floor to 22.2.
`zlib.crc32`, available from Node 22.2.0, computes ZIP CRC-32, and a project-authored decoder reads `.xz` streams of LZMA2 blocks, optionally behind Delta filters.
It refuses the branch-conversion filters that serve executables, which liblzma and Java's XZ library accept; ontology documents do not use them.
Decoding is slower than native liblzma, and the package no longer needs a native binding or an install script.

### DEC-023 — Parse the Turtle family with a first-party lexer and grammar

The owner approved a discovery step, then building a first-party Turtle and TriG parser, then its integration, all on 8 December 2026.
One lexer and one grammar read Turtle 1.2 and TriG 1.2, and in the lexer's line mode N-Triples 1.2 and N-Quads 1.2, behind the adapter's existing Lexer/StreamParser contract.
They keep the token stream, quad order, blank-node labels and error messages of N3.js 2.13.12, so token budgets, resource limits and source locations do not change.
The lexer's token patterns and chunk-boundary decisions, and the base IRI rules, are adapted from N3.js, which is available under the MIT licence; they are recorded as governed derived material, and its notice is retained beside them.
The grammar is written from the W3C grammars, and where N3.js did not follow them, the parser follows the grammars, as SLICE-021 lists.
`n3` stays a runtime dependency for the Turtle writer until that is replaced.

### DEC-024 — Write Turtle with a first-party writer that keeps N3.js's output

The owner asked on 9 December 2026 to continue replacing `n3` after SLICE-021.
The Turtle storer writes only unprefixed triples in the default graph, grouped or one per line, so a short writer covers what it uses of N3.js.
The writer keeps the escaping, numeric and boolean abbreviations, grouping and line form of the N3.js 2.13.12 writer, so stored Turtle keeps its bytes.
Those rules are adapted from N3.js and recorded with the lexer as governed derived material under the same retained notice.
The storer loads the writer on first use, as it loaded `n3`, so the initial browser bundle does not grow.
`n3` then leaves the runtime and stays a development dependency, as the oracle of the parser and writer tests and of the offline W3C fixture generators.

### DEC-025 — Adapt the RDF/JS term and dataset factories into the package

The owner agreed on 9 December 2026 to replace the four remaining runtime dependencies, starting with `@rdfjs/data-model` and `@rdfjs/dataset`.
The parsers, mappings and writers create every RDF term through `internal/rdfjs/environment.js`, and each save numbers its blank nodes with a factory of its own, so the term factory keeps `@rdfjs/data-model`'s term shapes, equality, default datatypes and blank-node labels.
The parsers fill the compact graph, so the indexed DatasetCore serves only datasets built elsewhere, such as the tests' inputs.
The RDF read view replays such a dataset's iteration and match order through its construction methods, so the dataset keeps `@rdfjs/dataset`'s identifiers, entity numbering, indexes and method names.
Both modules are adapted from the packages, which are available under the MIT licence, and are recorded as governed derived material with their notices retained beside them.
The packages then leave the runtime and stay development dependencies, as the oracles of the differential tests.

### DEC-026 — Adapt the IRI grammar of `@hyperjump/uri` into the package

The owner agreed on 9 December 2026 to continue with `@hyperjump/uri` after the RDF/JS factories.
Seven modules use it: the RDF/XML document format, the OWL 2 DL, source-structure and XML-literal profile checks, and the Functional Syntax, OWL/XML and RDF/XML writers.
They call only `parseIri`, and `parseUri` for XML literal namespaces, to accept or reject an identifier without normalizing it; the RDF/XML writer also names its banner comments from the parsed path and fragment.
`internal/iriSyntax.js` keeps the library's RFC 3987 and RFC 3986 expressions, error messages and component groups, so every check accepts and splits the same identifiers.
It is adapted from the library, which is available under the MIT licence, and is recorded as governed derived material with its notice retained beside it.
The library then leaves the runtime and stays a development dependency, as the oracle of the differential test.

## Slices

### SLICE-016 — Move `jsonld` to development dependencies (DEC-018)

Proof: the full suite, the JSON-LD conformance and browser tests, `node scripts/build-jsonld-provider.mjs --check`, governance, and the root npm evidence rebound to the new lock with every archive reused.

Result: the governance record keeps the provider's conformance, security and browser-cost facts under a new `bundledComponents` list, which the dependency review digest now covers.
The root evidence reused all 678 archives; the JSON-LD provider and the artifact action rebuilt byte-identically and record the new lock digest.

### SLICE-017 — First-party RDF/XML parser (DEC-019)

Build the grammar beside the current parser behind the adapter's implementation loader, then compare both on every fixture before switching the default.
Proof: all 166 W3C cases, the Java differential, the adapter, stream, resource and browser suites, closure witnesses identical on the UO workloads, and fresh-worker and in-process timing against `b3f00ac3`.
Abort if the grammar cannot match the suite and the differential without weakening a check.

Result: the adapter parses with a first-party XML event reader and grammar, and `internal/parsing/iriResolution.js` now serves both XML parsers.
All 166 W3C cases pass from string and stream sources, and the datasets equal the earlier parser's on all seven UO documents and the repository's RDF/XML fixtures.
A drop-in swap was speed-neutral, because the reader lexed the prepared text again; stream preparation now hands its tokens to the reader, so streamed input is lexed once.
In-process loads of the UO Extended closure then took 0.925 (0.891–0.961) of the base time over 30 rounds, with the same 19,994 axioms.
In alternating fresh-worker blocks, the median load took 0.910 (0.886–0.934) of the base time under the normative profile over 16 blocks and 0.960 (0.943–0.976) under the Java profile over 32 blocks, with identical models.
The base was a location-matched copy of `929412a7`, whose load path equals `b3f00ac3`'s.

The browser build still loads the parser on first use.
Its lazy closure fell from 163,119 to 16,790 minified bytes, and from 46,950 to 5,682 gzip bytes, measured by `util/measure-owlapi-rdfxml-browser-cost.mjs` on both trees.
The capability matrix now records RDF/XML as a first-party capability, and the reviewed browser import map no longer pins the earlier parser's six provider packages.

A following commit made `rdfxml-streaming-parser` a development dependency.
The grammar's differential tests, the string-preparation tests and the offline W3C fixture generator keep it as an oracle.
The memoized provider subclass left with it, and so did its governance record.
The root evidence reused all 678 archives, and the JSON-LD provider and the artifact action rebuilt byte-identically to record the new lock digest.

The grammar keeps the earlier parser's acceptance rules, messages, emission order and blank-node creation order, and departs from it only where that parser lost or misstated data against the W3C grammar:
- text that a comment or processing instruction interrupts is joined, not truncated to its last piece;
- `xml:base` on a property element applies to that element's `rdf:resource`, `rdf:datatype` and `rdf:ID`;
- a property element's `rdf:ID` reifies only that property's statement, not also its child node's type and attribute statements;
- `its:version` is ignored on node elements as on property elements.

### SLICE-018 — First-party language tags (DEC-020)

Proof: the existing language-tag tests, a differential against `bcp-47` over the tags in every fixture and generated edge cases, then removal of the patch.

Result: `internal/parsing/languageTag.js` matches the RFC 5646 grammar with one anchored expression and checks the 26 grandfathered tags as whole tags.
The differential compared 1,436,430 distinct tags: every language tag in the repository's tracked files, every sequence of up to four subtags drawn from 26 shapes, each grandfathered tag in three cases and with suffixes, and a million random tags.
It reports the same kind as `bcp-47` for every ASCII tag.
It rejects tags with characters outside ASCII that `bcp-47` lowercased into letters, such as the Kelvin sign, because RFC 5646 subtags are ASCII.
A check takes about 49 ns instead of 220 ns.
The unit tests cover the examples of RFC 5646 appendix A and each production's limits, so no development copy of `bcp-47` stays as an oracle.
A permalink at `a3b290f1` keeps the earlier plan's link to the removed patch.

### SLICE-019 — First-party JSON-LD response decoding (DEC-021)

Proof: the response decoding tests for each encoding with and without a byte-order mark and with malformed input.

Result: `io/node/unicodeDecoder.js` decodes the five encodings that `readJavaJsonDocument` detects.
A differential of 200,000 generated byte sequences in each encoding, decoded whole and streamed with random chunk boundaries, found no difference from `iconv-lite` 0.7.3 in one million decodings.
The recorded Java transport vectors still pass, and unit tests pin the malformed-input results.
`iconv-lite` and `safer-buffer` stay in the lock only as development packages that `pacote` needs.

### SLICE-020 — No native XZ binding (DEC-022)

Proof: the recorded Java compression vectors, a differential against liblzma before its removal, unit tests on liblzma-made fixtures, and the projected runtime policy.

Result: the differential covered every preset, all four check types, Delta filters, LZMA2 property variants, multi-block and concatenated streams and stream padding.
It found no difference in outcome or bytes over 587 encoded cases and 17,100 corrupted variants.
On a 1.1 MB ontology, decoding ran at 95 MB/s against liblzma's 230 MB/s, about 12 ms instead of 5 ms.
The unit tests decode fixtures made by liblzma 5.2.3 at every chunk size, reject truncation at every length, and never return changed data when any single byte changes.
The runtime policy's Node 22 minimum became 22.2.0 and is projected into the engine range, the release policy, the README and CONTRIBUTING; hosted consumer qualification at the new minimum comes with the next CI run.
`lzma-native`, its native-build helpers and the hoisted `readable-stream` 3 with two dependencies left the lock.

### SLICE-021 — First-party Turtle-family parser (DEC-023)

Proof: the W3C Turtle, TriG, N-Triples and N-Quads suites through the adapter; token and quad differentials against N3.js on the W3C sources, local documents and generated stress input in several chunk sizes; the adapter's budget, browser and resource suites; mutation fuzzing; and fresh-worker timing against a location-matched copy of `1abd630d`.

Result: all 387 Turtle, 418 TriG, 99 N-Triples and 114 N-Quads W3C cases pass through the adapter, as they did with N3.js, and 357 of the 358 rejections that both parsers make report N3.js's line and column.
The lexer reproduces N3.js's tokens exactly on every W3C source in both modes, in chunks down to one character, except that an empty stream also yields an end-of-file token.
On 274 local ontology and policy documents of 23.3 MB with 380,500 quads, the parser emits N3.js's quads in N3.js's order at three chunk sizes, and the adapter's 42 budget outcomes are identical.
220,000 mutated documents over six seeds caused no crash or hang, and every disagreement was one of the departures below.
IRI resolution matched N3.js over 201,025 references against hierarchical bases.

In alternating fresh workers, parsing alone took 0.767 (0.755–0.773) of N3.js's time for the 1.09 MB benchmark Turtle and 0.710 (0.701–0.729) for 200,000 N-Triples.
Through the adapter it took 0.887 (0.849–0.894) and 0.893 (0.882–0.906) of the base tree's time.
Whole loads, where translation dominates, took 0.977 (0.971–1.000) for the generated Turtle ontology and 0.943 (0.887–0.953) for the OntoBench ontology under the Java profile.
The browser build still loads the parser on first use, and its lazy closure fell from 203,026 to 24,171 minified bytes, and from 57,917 to 8,413 gzip bytes, measured by `util/measure-owlapi-turtle-browser-cost.mjs` on both trees.
`n3` now loads only to write Turtle, and the bundle keeps only its writer: 13,070 minified bytes.

The parser departs from N3.js only where N3.js did not follow the RDF 1.2 grammars:

- it rejects collections, compound blank nodes and reified triples inside triple terms, which N3.js accepted;
- it rejects a datatype after anything but a string, which N3.js read as an IRI, so that `VERSION "1.2"^^<x> <p> <o> .` became a triple;
- it rejects reified triples and annotation blocks that are still open when a statement ends, a graph nested in an unclosed TriG graph, and a directive after a statement inside a graph, which N3.js accepted;
- it accepts an anonymous reifier, `~ []`, and a reified triple as the last statement of a TriG graph, which N3.js rejected;
- it keeps the reifying and collection triples of nested reified triples in their named graph, where N3.js used the default graph;
- dot segments above the root of a base without an authority keep the scheme, which N3.js dropped.

No local document is affected.
The five RDF 1.2 TriG reifier and annotation evaluation cases that were excluded for an N3.js gap pass with both parsers, and a following commit made them required, so all 418 TriG cases are.
That commit also gave the conformance fixture generators the repository's json-quality limits, without which the shared classification manifest no longer formatted.
`n3` stayed a runtime dependency for the Turtle storer until SLICE-022, and the parser's tests keep it as their oracle.

### SLICE-022 — First-party Turtle writer (DEC-024)

Proof: a differential against N3.js's writer over every UTF-16 code unit, generated numeric lexical forms and random grouped statement sequences; the storer, literal-fragment and output-limit suites; saved documents compared byte for byte with a location-matched copy of `40941bcb` over the local corpus under both profiles and every writer option; and save timing in alternating fresh workers.

Result: `internal/storage/turtle/turtleWriter.js` writes what the storer used of N3.js's writer, and long literals now take their statement head, escaping and suffix from it instead of probing N3.js's writer with empty literals.
The differential matched N3.js for all 65,536 UTF-16 code units in literals and IRIs, 20,000 generated lexical forms under the four abbreviated datatypes, and 2,000 random grouped documents.
The storer then saved 365 local documents: the ontology files of this repository and of the UO repository, and two synthetic documents with long literals and anonymous individuals.
All 2,365 outputs, 271 million characters, matched the earlier storer byte for byte: 1,444 single-line outputs under the Java profile with each of four writer options, and 921 grouped outputs under the normative profile with strict and compatible parsing.
Both trees refused the same loads and saves with the same messages.
Saving took 1.012 (0.993–1.042) of the earlier time for the generated benchmark ontology and 1.001 (0.944–1.048) for the OntoBench ontology under the Java profile, and 0.952 (0.890–0.977) for the generated ontology under the normative profile, in 16 alternating fresh-worker blocks each.
A first version that scanned for escapes in JavaScript was 3.5% slower under the Java profile; the native pre-check that N3.js also uses recovered it.
The storer loads the writer on first use, and the writer imports nothing, so the initial browser graph keeps its three chunks and is 503 minified bytes smaller.
The writer's lazy chunk is 2,378 minified and 1,149 gzip bytes, where N3.js's writer took 13,070 and 4,554, and the bundle no longer contains `n3`.
The reviewed browser import map no longer pins `n3`, `readable-stream`, `abort-controller` or jspm's `buffer`, `events`, `process` and `string_decoder` polyfills: 13 pinned files and the jspm.io scope left it.
A release candidate built from this tree passed its installed-consumer checks, and browser-consumer preparation generated the same import map through jspm.io.

A following commit made `n3` a development dependency.
The parser and writer tests and the offline W3C fixture generators keep it as their oracle.
The ten packages that only it brought into a production install left with it: its `readable-stream` copy, `abort-controller`, `event-target-shim`, `buffer`, `base64-js`, `ieee754`, `events`, `process`, `string_decoder` and `safe-buffer`.
The package now has four runtime dependencies and no transitive ones.
The root evidence reused all 668 archives, and the JSON-LD provider and the artifact action rebuilt byte-identically to record the new lock digest.
A release candidate built from that tree passed its installed-consumer checks, which now resolve 5 npm occurrences in each layout instead of 16.

### SLICE-023 — First-party RDF/JS factories (DEC-025)

Proof: differentials against both packages over term shapes, equality across factories, blank-node labels, copied foreign terms and random dataset operations; the read view, graph policy, compact graph and translator suites, which build their datasets through the environment; saved Turtle and RDF/XML compared byte for byte with a location-matched copy of `89002266`; load timing in alternating fresh workers; and the browser build and import map.

Result: `internal/rdfjs/dataModel.js` and `internal/rdfjs/datasetCore.js` replace the packages behind `internal/rdfjs/environment.js`, and each save's blank-node factory now comes from the first.
The differentials match both packages on term shapes, equality in both directions across the two factories, blank-node labels and copied foreign terms, and over 2,400 random add, delete, has and match operations the datasets return the same quad objects in the same order.
The read view, graph policy, compact graph and translator suites, which build their datasets through the environment, pass unchanged, including the read view's replays through the dataset's construction methods.
Saving 365 local documents as Turtle and RDF/XML under both profiles and every writer option, all 3,032 outputs, 338 million characters, matched `89002266` byte for byte, and both trees refused the same loads and saves.
In 12 alternating fresh-worker blocks each, parsing 200,000 N-Triples took 0.997 (0.973–1.033) of the earlier time, and loading took 1.006 (0.976–1.020) for the generated Turtle ontology, 1.003 (0.956–1.023) for OntoBench and 1.015 (0.936–1.054) for UO Extended under the Java profile.
The initial browser graph keeps its three chunks and is 241 minified and 121 gzip bytes smaller, and the reviewed import map no longer pins the twelve files of the two packages.
A release candidate built from this tree passed its installed-consumer checks, and browser-consumer preparation generated the same import map through jspm.io.

A following commit made `@rdfjs/data-model` and `@rdfjs/dataset` development dependencies, which the differential tests keep as their oracles.
The package now has two runtime dependencies, `@hyperjump/uri` and `@xmldom/xmldom`, and no transitive ones.
The root evidence reused all 668 archives, and the JSON-LD provider and the artifact action rebuilt byte-identically to record the new lock digest.
A release candidate built from that tree passed its installed-consumer checks, which now resolve 3 npm occurrences in each layout instead of 5.

### SLICE-024 — First-party IRI grammar (DEC-026)

Proof: a differential against `@hyperjump/uri` over structured edge cases, generated strings and the IRIs of the W3C Turtle sources; the format, profile and writer suites; saved Turtle, RDF/XML, Functional Syntax and OWL/XML compared byte for byte with a location-matched copy of `1ef51e20`; and the browser build and import map.

Result: `internal/iriSyntax.js` replaces the library in all seven modules.
The differential gives the library's result, components or message, for 56 structured edge cases, 40,000 generated strings and the 341 distinct bracketed identifiers of the W3C Turtle sources.
Saving 365 local documents as Turtle, RDF/XML, Functional Syntax and OWL/XML under both profiles and every writer option, all 4,597 outputs, 585 million characters, matched `1ef51e20` byte for byte, and both trees refused the same loads and saves with the same messages.
The library built all of its parsers when imported, and the module builds only the two it serves, so the initial browser graph keeps its three chunks and is 2,235 minified and 822 gzip bytes smaller; the reviewed import map no longer pins the library.
A release candidate built from this tree passed its installed-consumer checks, and browser-consumer preparation generated the same import map through jspm.io.

A following commit made `@hyperjump/uri` a development dependency, which the differential test keeps as its oracle.
The package now has one runtime dependency, `@xmldom/xmldom`, which has none of its own.
The root evidence reused all 668 archives, and the JSON-LD provider and the artifact action rebuilt byte-identically to record the new lock digest.
A release candidate built from that tree passed its installed-consumer checks, which now resolve 2 npm occurrences in each layout instead of 3.

### Later candidates

- `@xmldom/xmldom`: a first-party replacement once its call sites are mapped.

## Evidence and reversal

Each slice changes the root lock, so the root npm evidence is rebound with the existing acquisition, reusing every archive, and the third-party, rights and dependency-governance records follow through their owning tools.
Each slice is one commit or a short series, revertible on its own.
Performance claims use the measurement method of the previous plan: alternating fresh-worker blocks and in-process interleaving against a location-matched copy of `b3f00ac3`.
