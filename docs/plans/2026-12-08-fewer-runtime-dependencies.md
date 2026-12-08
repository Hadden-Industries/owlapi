# Fewer runtime dependencies, starting with a first-party RDF/XML parser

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
The Turtle writer is the next candidate; the other later candidates are not started.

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
`n3` stays a runtime dependency for the Turtle storer, and the parser's tests keep it as their oracle.

### Later candidates

- `n3`: a first-party Turtle writer would leave `n3` only as a development oracle; together with SLICE-017 it releases the shared polyfills.
- `@hyperjump/uri`, `@rdfjs/data-model`, `@rdfjs/dataset` and `@xmldom/xmldom`: small first-party replacements once their call sites are mapped.

## Evidence and reversal

Each slice changes the root lock, so the root npm evidence is rebound with the existing acquisition, reusing every archive, and the third-party, rights and dependency-governance records follow through their owning tools.
Each slice is one commit or a short series, revertible on its own.
Performance claims use the measurement method of the previous plan: alternating fresh-worker blocks and in-process interleaving against a location-matched copy of `b3f00ac3`.
