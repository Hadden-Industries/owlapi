# Profiling Universal Ontology and WebVOWL’s default ontologies

Measured on 29 November 2026.
The four Universal Ontology roots have the clearest opportunity for faster OWL loading.
Supplying the pinned documents as byte streams and reusing two integer arrays during RDF graph lookups reduced warm load latency by **21–29% across the four roots and both JS profiles**.
Every root and imported document still matched released Java OWLAPI 5.5.1.
The highest JS peak in each combined trial was below the lowest of that root’s three Java peaks.
Java still completed these loads faster.
[Recorded measurements](measurements.json)

For the other six entries, opening the WebVOWL menu item decodes a packaged visualization.
A different experiment cut **76–80%** from repeat opens by readmitting a previously validated checkpoint.
Improving RDF/XML parsing affects raw-source conversion for these examples.
Checkpoint reuse affects the chooser a user actually clicks.
[WebVOWL chooser][chooser] · [Worker operations][wv-worker]

## Ten inputs and their Java comparison

The chooser at WebVOWL `785d6c63` defines ten entries.
Its four publisher aliases were resolved to the agreed **20260912** versions.
Its six packaged examples were traced to the OWL bytes and actual imports recorded by WebVOWL’s regeneration manifest.
The separate internal `benchmark` asset has no chooser entry.
In particular, PersonasOnto uses the 11,430-byte Protégé Dublin Core document at the manifest’s hash.
The current external file has a different hash.
[Chooser][chooser] · [Regeneration manifest][presets] · [Fixture catalogue][catalogue]

Each time below is the median of five warm public loads on a fresh manager per load.
Each peak is the median Windows process high-water working set after a first load in three fresh processes.
The two JS columns use the same source build, `40494c26`, in compatible parsing mode.
Each ontology has one released-Java performance series shared by both profiles.
“Match” includes the native structural comparison and the mapped documents where applicable.
Timing for a structurally different result is diagnostic.

| Chooser entry            | Mapped imports | Java ms | JS Java-compatible ms | JS Normative v1 ms | Peak MiB, Java / JS Java-compatible / JS Normative | Both JS profiles vs Java |
| ------------------------ | -------------: | ------: | --------------------: | -----------------: | -------------------------------------------------- | ------------------------ |
| ISO/IEC 11179-3          |              1 |    52.5 |                  86.0 |               90.7 | 143 / 129 / 133                                    | Match                    |
| Universal Reference Data |              2 |    66.1 |                 226.6 |              248.7 | 224 / 177 / 193                                    | Match                    |
| Universal Core           |              5 |    85.8 |                 295.8 |              325.8 | 274 / 206 / 212                                    | Match                    |
| Universal Extended       |              6 |   100.6 |                 393.6 |              428.7 | 292 / 200 / 206                                    | Match                    |
| FOAF                     |              0 |     9.6 |                   7.2 |               10.4 | 128 / 94 / 96                                      | Different                |
| GoodRelations            |              0 |    23.3 |                  22.9 |               27.4 | 132 / 116 / 116                                    | Match                    |
| MUTO                     |              0 |     7.2 |                   3.7 |                4.1 | 119 / 89 / 89                                      | Match                    |
| OntoViBe                 |              1 |    16.4 |                   6.7 |                7.2 | 131 / 90 / 91                                      | Different                |
| PersonasOnto             |              1 |    14.4 |                  12.3 |               12.4 | 131 / 97 / 97                                      | Match                    |
| SIOC                     |              0 |    13.7 |                   7.7 |               10.0 | 128 / 96 / 97                                      | Different                |

Three cases illustrate why axiom counts alone cannot qualify an optimization.

- **FOAF.**
  Java returned seven ground axioms missing from each JS model.
  There were six JS-only axioms under the Java profile and seven under Normative v1.
  For example, Java records an object-property domain for `foaf:aimChatID` while JS records a data-property domain.
- **OntoViBe.**
  Its Turtle import matched.
  Java’s root retained one extra anonymous-individual component containing an `owl:hasSelf` annotation assertion with the Boolean value true.
  The comparator permits consistent renaming of anonymous individuals.
- **SIOC.**
  Both sides returned 634 axioms.
  Two Java-only and two JS-only axioms include different property typing for `sioc:delivered_at`.

These results identify three Java-profile parity cases for separate diagnosis.
The timing study establishes the differences and leaves their normative interpretation open.
[Native deltas and examples](measurements.json)

## Where a UO load spends time

The JS phase times below cover each root and its full closure.
They are exclusive wall-time shares inside profiled public loads.
Java-compatible UO runs spent **51–53% parsing RDF/XML**, about **10% preparing declarations and imports**, and **35–36% reconstructing OWL**.
Under Normative v1 the corresponding ranges were **48–50%**, **10–11%** and **38–40%**.
The small Turtle document, manager operations and other work account for the remainder.

| Observation                                                                                                | What it explains                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| XML DOM validation through `parsePreparedXml` appeared on 22–23% of Java-compatible UO samples.            | The string route scans XML structure and can make a DOM validation or literal-metadata pass before the RDF parser emits statements. The six distinct RDF/XML documents in these closures contained 26 `parseType="Collection"` attributes and no literal `XMLLiteral` marker. Collections still require namespace-aware validation. [String input path][rdfxml] · [RDF/XML grammar][rdfxml-spec] |
| Imports are real work, with zero network requests.                                                         | Reference Data and ISO together accounted for **73%** of Core’s profiled Java-compatible load and **55%** of Extended’s. Core parsed and reconstructed each of its six documents once, and Extended each of its seven once. The measured closures made zero extra `discoverSourceRoles` calls. Repeated full import loading within one operation did not explain the gap.                        |
| `CompactRdfGraph.#matchedOrder` appeared on about 6–8% of Java-compatible UO samples.                      | The graph already interns terms, stores integer rows and builds indexes lazily. On a multirow match it still constructs a fresh rank map and repeatedly looks up ranks while sorting. This is a smaller, independent cost after syntax parsing. [Compact graph][compact] · [Existing read-model decision][read-model]                                                                            |
| Java’s main-thread load samples included 18–24% in the XML reader and 21–30% in RDF/XML mapping across UO. | Released OWLAPI handles eligible statements immediately and defers the remaining ones. Its loader also does measurable indexing and caching. These percentages describe Java’s own, shorter load. The profiler families do not provide a millisecond-for-millisecond pairing with JS phases. [Released Java handlers][java-handlers]                                                             |
| The JS garbage collector accounted for roughly 2–3% of Java-compatible UO samples.                         | The observed XML and graph operations offer more leverage than increasing the V8 heap limit. Both engines already had the same 2 GiB heap ceiling.                                                                                                                                                                                                                                               |

The other inputs exercise different code.
**85%** of the Java-compatible PersonasOnto load was in its OWL/XML parser.
OntoViBe exercised Turtle twice, once per document.
GoodRelations resembled UO in the raw RDF/XML test.
MUTO was already substantially faster than Java.
An RDF/XML change therefore has different value across this small set alone.
[Per-input phase times, sample counts and stacks](measurements.json)

## Two interventions under controlled measurement

**Byte input.**
The experiment changed only the shared worker’s transport to `StreamDocumentSource` for each pinned document.
Local reads then take place inside the timed load.
The string control obtains root text before its public load clock starts.
The byte route uses the existing incremental XML parser and its literal-fragment handling.
This is a practical application of RDF4J Rio’s event-handler approach and the RDF/JS streaming parser already used by OwlAPI.
XML base resolution, namespace bindings, collection order, literal markup and entity budgets are part of the required outputs and constraints.
[Rio parsing][rio] · [RDF/JS streaming parser][rdfjs-parser] · [RDF/XML literal production][rdfxml-spec]

**Reusable row ranks.**
A process-local prototype replaced the per-match rank map with a rank array and a generation array indexed by the graph’s existing term IDs.
A new generation preserves the original encounter order without clearing the full arrays on every match.
Both arrays are private to the graph and released with it.
Their backing storage costs **8 bytes per interned term per live graph** once used.
The N3 store and the RDF-3X research engine both demonstrate the value of dictionary-coded identifiers for repeated lookups.
Sparse-set implementations illustrate how reusable indexed storage can avoid repeated initialization.
Here the change applies specifically to ordering a match, since OwlAPI already has a term dictionary and multiple index orders.
[N3.Store][n3] · [RDF-3X paper][rdf3x] · [Sparse array reuse][sparse] · [Experimental implementation][ranks]

Each percentage is the median of **three within-block reductions** in warm latency.
The combined candidate was measured separately against its own interleaved control.
Its two gains were never added.
The comparison to Java uses the original fresh Java series for that root.

| Root            | JS profile      | Byte input alone | Row ranks alone |  Combined | Combined ms | JS / Java time | Combined JS / Java peak MiB |
| --------------- | --------------- | ---------------: | --------------: | --------: | ----------: | -------------: | --------------------------: |
| ISO/IEC 11179-3 | Java-compatible |            18.3% |            4.7% | **23.2%** |        64.2 |          1.22× |                   123 / 143 |
| ISO/IEC 11179-3 | Normative v1    |            16.3% |            6.4% | **23.1%** |        70.6 |          1.35× |                   127 / 143 |
| Reference Data  | Java-compatible |            22.6% |            2.2% | **29.2%** |       168.0 |          2.54× |                   132 / 224 |
| Reference Data  | Normative v1    |            20.5% |            8.7% | **21.3%** |       193.3 |          2.92× |                   138 / 224 |
| Core            | Java-compatible |            21.0% |            4.1% | **27.6%** |       215.1 |          2.51× |                   150 / 274 |
| Core            | Normative v1    |            20.7% |            1.0% | **24.4%** |       250.8 |          2.92× |                   156 / 274 |
| Extended        | Java-compatible |            22.9% |            4.8% | **29.3%** |       279.3 |          2.78× |                   194 / 292 |
| Extended        | Normative v1    |            21.1% |            3.7% | **27.7%** |       312.6 |          3.11× |                   196 / 292 |

The combined candidate improved every measured UO block.
The separate rank experiment had small or variable gains on some inputs.
In the Java-profile controls, streaming improved GoodRelations by 22.3% and MUTO by 11.7%, while the ranks alone improved each by about 1%.
All trialled roots and mapped documents matched Java, made the expected import requests, and retained the control’s JS diagnostic fingerprint.
First-load peak includes the whole process, so a change in that number cannot be read as the number of bytes occupied by the arrays.

**The next raw-load bottleneck is OWL reconstruction.**
With both changes in place, reconstruction occupied about **42–44%** of Java-compatible UO time and **47–49%** under Normative v1.
On the Java-compatible runs, the private `termKey` function still serializes term identity and appeared among the leading self samples.
Prototype a graph-scoped integer key for private lookups and preserve the current serialized spelling wherever it is an observable identifier.
Measure allocator and lookup cost separately.
This is an unmeasured proposal.
[Translator][translator] · [RDF-3X][rdf3x]

## What a WebVOWL user would experience

A second set of runs invoked WebVOWL’s actual worker operations on verified bytes in memory.
The locked WebVOWL checkout uses npm `owlapi` as an alias for `@hadden-industries/owlapi@0.1.0-rc.3`.
For the four live-OWL entries, an isolated process also resolved that alias to OwlAPI source `40494c26`.
Each pair used the same WebVOWL code, inputs, default heuristic mapping and normal model limits.
No changes to the WebVOWL checkout or its installed dependency were needed.
[Consumer loading][wv-loading] · [Worker operations][wv-worker]

| UO worker open  | Locked package ms | Current source ms | Reduction | Renderable occurrences |
| --------------- | ----------------: | ----------------: | --------: | ---------------------: |
| ISO/IEC 11179-3 |               505 |               350 |     30.6% |                    701 |
| Reference Data  |             1,357 |               947 |     30.2% |                  1,423 |
| Core            |             1,859 |             1,303 |     29.9% |                  2,192 |
| Extended        |             2,445 |             1,693 |     30.8% |                  3,331 |

These are median warm **whole-worker** times from the dependency experiment.
All four produced the same fingerprint of inspection records and occurrences on every run.
With the locked dependency, Extended’s ordinary warm profile separately measured about 1,034 ms in OWL loading, 270 ms in assessment, 526 ms in projection, 417 ms in admission and 97 ms in checkpointing.
Some other instrumented spans contain these stages.
The source dependency improvement was observed independently of the byte-input and rank experiments.
The three percentages cannot be combined into an application speed prediction.

For the six bundled examples, **27–32% of the worker’s execution samples** were attributed to `refinedRdf.js` using the nearest classified frame.
The implementation already indexes incident quads, memoizes ground digests and batches hashes.
First-open work includes blank-node refinement, canonical-byte validation, model admission and display-order keys.
WebVOWL uses different mappings for compatible-artifact IDs and display-order keys.
Any reusable proof must identify its exact dataset, purpose and policy.
RDFC’s own algorithm and implementation retain intermediate hashes within a canonicalization operation.
[WebVOWL refinement][refinement] · [W3C dataset canonicalization][rdf-canon] · [Digital Bazaar implementation][canon-impl]

**Repeat opens have a cheaper, tested route.**
After a normal first open, the diagnostic retained a revision-zero checkpoint, mapped visualization, correspondence and root-byte digest.
On each hit it hashed the current input, cloned the retained entry and invoked WebVOWL’s existing `recover-model` operation.
The returned inspection records, occurrences, display-order keys and the reused placement/correspondence data matched the normal open fingerprint in all 18 paired trials.

| Bundled preset | Normal reopen ms | Validated checkpoint ms | Reduction | Serialized entry KiB |
| -------------- | ---------------: | ----------------------: | --------: | -------------------: |
| FOAF           |              142 |                      31 |     78.0% |                  240 |
| GoodRelations  |              292 |                      70 |     75.9% |                  541 |
| MUTO           |               48 |                      10 |     78.5% |                   73 |
| OntoViBe       |              102 |                      21 |     77.1% |                  140 |
| PersonasOnto   |              191 |                      45 |     78.1% |                  295 |
| SIOC           |              175 |                      35 |     79.8% |                  267 |

The size column measures V8’s serialization of one entry.
Browser heap use requires its own measurement.
A first visit still pays for normal admission.
The existing WebVOWL result cache already has bounded, privately owned entries for live OWL.
Extend that owner to packaged inputs with exact-byte, application/reader version, mapping purpose, limits and revision checks.
Preserve visualization/correspondence from the admitted entry and discard it on incompatible input or edits.
A cache miss follows the ordinary path.
[Existing cache][wv-cache] · [Worker readmission][wv-worker]

## Proposed implementation order

1. **Qualify the current OwlAPI package in WebVOWL.**
   The largest end-to-end gain already exists in the source checkout.
   Repeat the four opens using the built, installed package in the actual browser worker.
   Verify the model, diagnostics, preview, scene placements, selection, editing and export.
   Measure input acquisition, worker transfer, first visible graph and completion separately.
2. **Prefer byte input for acquired OWL bytes.**
   WebVOWL currently decodes bytes into a string before calling OwlAPI.
   Exercise the same bounded byte source for the root and imports, preserving original document IRIs and metadata.
   Compare both profiles and the existing XML literal, prefix/base, entity, malformed-input, streaming-boundary, cancellation and resource-limit tests.
   Qualify OWL/XML independently.
   The UO gains here concern closures dominated by RDF/XML.
3. **Adopt the bounded graph-rank prototype after wider regression testing.**
   Keep it lazy and per graph, preserve duplicate elimination and provider-visible ordering, test generation rollover and release, and fall back to the existing method above the chosen scratch budget.
   Check small and large inputs, named graphs and both profiles.
   Require per-root process peak at or below the Java reference in repeat measurements.
   ISO/IEC 11179-3 had the smallest initial median margin, roughly **10 MiB** for Normative v1.
4. **Add revision-zero checkpoint reuse for repeat preset opens in WebVOWL.**
   Start with one retained entry and measure resident browser memory as well as hit, miss and eviction latency.
   Exercise changed bytes, limits, reader version and edited revisions.
   Keep the first-open canonicalization and the Java-profile differences above as separate work.
5. **Investigate private term-key work next.**
   Reprofile after byte input and row ranks land.
   Compare a bounded dictionary-ID path with the existing value-key implementation under the same pinned inputs.
   For first-open VOWL refinement, profile repeated signature construction and validate any reuse against exact canonical output, including symmetric blank nodes.
   [OWL mapping requirements][owl-map] · [RDF canonicalization][rdf-canon]

## Measurement and replay

- One Windows x64 host, Core i9-12900K, Node 26.13.1 and Temurin 25.0.5.1+2-LTS.
  The native worker used the released OWLAPI 5.5.1 Maven lock.
  The JS library subject was the source checkout.
  Workers ran sequentially with 2 GiB heap ceilings.
  Timing excludes comparison serialization, browser rendering and network acquisition.
  HTTP-IRI imports were allowed through the exact pinned local map for both JS profiles.
  Worker counters confirmed zero network attempts.
- Uninstrumented wall times and peak memory use the existing shared comparison workers.
  CPU attribution was collected in separate processes.
  V8 sampled at a requested 500 µs inside the measured public calls.
  JDK Flight Recorder sampled at a requested 2 ms.
  JDK method-trace events identified the outermost public load on the main thread, excluding startup and the first two warmups.
  The Java sample counts range from 78 to 269 per ontology.
  Treat small individual method counts as directional.
  Inclusive stack counts overlap.
  Exclusive phase intervals have warm-load wall time as their denominator.
  [Node Inspector][inspector] · [JDK Flight Recorder][jfr]
- WebVOWL figures use Node execution of the pinned production worker with in-memory input, an in-memory resolver and default limits.
  First-open and warm observations are retained separately.
  The desktop measurements do not establish browser frame time, network latency, resident browser memory, or package-release qualification.
  Three process blocks expose direction and variation on this host.
  They do not give a population-wide confidence interval.
- [Measurements](measurements.json) retain one input record per hash, actual imports, original timing samples, OS peaks, structural decisions, per-iteration phase and document times, CPU counts and ranked frames, plus the separate application and candidate observations.
  Full JFR recordings, private source exports and copied dependency trees are unnecessary for reading the results.

Run from the OwlAPI source checkout with installed development dependencies and a JDK matching `.java-version`.
Use sibling checkouts for WebVOWL at its [contract pin][contract] and Universal Ontology with the pinned external Git blobs available.
Set `--jdk`, `--webvowl`, `--universal` or `--cache` explicitly when locations differ.
The first acquisition can populate the shared hash-addressed input/JAR cache.
Later measurements use verified local bytes.
Give each replay a new output directory.

```powershell
$runner = 'util/owlapi-reference/profiling/ontology-loads.mjs'
$run = '.release/java-js-comparison/chooser-profile-replay'
$jdk = 'C:/Program Files/Eclipse Adoptium/jdk-25.0.5.10002-hotspot'
node $runner --part baseline --prepare --jdk $jdk --output "$run/baseline.json"
node $runner --part semantics --jdk $jdk --output "$run/semantics.json"
node $runner --part profile --jdk $jdk --baseline "$run/baseline.json" --output "$run/cpu.json"
node $runner --part application --output "$run/application.json"
node $runner --part application-profile --output "$run/app-cpu.json"
node $runner --part application-source --only H1,H2,H3,H4 --output "$run/web-source.json"
node $runner --part reopen --only O1,O2,O3,O4,O5,O6 --output "$run/reopen.json"
node $runner --part experiments --jdk $jdk --only H1,H2,H3,H4,O2,O3 --output "$run/experiments.json"
node $runner --part combined --jdk $jdk --only H1,H2,H3,H4 --output "$run/combined.json"
node $runner --part candidate-profile --jdk $jdk --only H1,H2,H3,H4 --baseline "$run/baseline.json" --output "$run/candidate-cpu.json"
node util/owlapi-reference/profiling/results.mjs $run "$run/measurements.json"
```

[chooser]: https://github.com/Hadden-Industries/webvowl/blob/785d6c6301e8df4303dbf57f7492e5df06f6705b/src/app/js/ui/ontologySuggestions.js
[presets]: https://github.com/Hadden-Industries/webvowl/blob/785d6c6301e8df4303dbf57f7492e5df06f6705b/docs/reviews/canonical-vowl-example-regeneration.json
[catalogue]: ../../../util/owlapi-reference/comparison-fixtures.json
[contract]: ../../release/owl-contract-sources.json
[read-model]: ../../adr/0013-bounded-private-read-models.md
[rdfxml]: ../../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js
[translator]: ../../../internal/mapping/rdfToOwlTranslator.js
[compact]: ../../../internal/rdfjs/compactRdfGraph.js
[ranks]: ../../../util/owlapi-reference/profiling/experimental-ranks.mjs
[wv-worker]: https://github.com/Hadden-Industries/webvowl/blob/785d6c6301e8df4303dbf57f7492e5df06f6705b/src/app/js/controller/canonicalVowlWorkerOperations.js
[wv-loading]: https://github.com/Hadden-Industries/webvowl/blob/785d6c6301e8df4303dbf57f7492e5df06f6705b/packages/vowl/src/owl/loading.js
[wv-cache]: https://github.com/Hadden-Industries/webvowl/blob/785d6c6301e8df4303dbf57f7492e5df06f6705b/src/app/js/controller/validatedOwlResultCache.js
[refinement]: https://github.com/Hadden-Industries/webvowl/blob/785d6c6301e8df4303dbf57f7492e5df06f6705b/packages/vowl/src/refinedRdf.js
[java-handlers]: https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/TripleHandlers.java#L346
[rio]: https://rdf4j.org/documentation/programming/rio/
[rdfjs-parser]: https://github.com/rdfjs/rdfxml-streaming-parser.js
[rdfxml-spec]: https://www.w3.org/TR/rdf-syntax-grammar/#parseTypeLiteralPropertyElt
[owl-map]: https://www.w3.org/TR/owl2-mapping-to-rdf/
[n3]: https://rdf.js.org/N3.js/docs/N3Store.html
[rdf3x]: https://www.vldb.org/pvldb/vol1/1453927.pdf
[sparse]: https://research.swtch.com/sparse
[rdf-canon]: https://www.w3.org/TR/rdf-canon/
[canon-impl]: https://github.com/digitalbazaar/rdf-canonize/blob/main/lib/RDFC10.js
[inspector]: https://nodejs.org/api/inspector.html#cpu-profiler
[jfr]: https://inside.java/2025/06/03/new-jfr-jdk25/
