# Profiling Universal Ontology and the WebVOWL chooser

Measured on 29 November 2026 with released Java OWLAPI 5.5.1 and the installed JavaScript package built from `2b945355eebda83872f1b0f01c6213f6a7f54987`.
The Java-compatible profile reproduced Java’s model on all ten chooser ontologies in compatible mode, including FOAF, OntoViBe and SIOC.
Both JS profiles used less peak process memory than Java on every compatible load.
[Interactive corpus report](../java-js-comparison/index.html) · [CPU profiles and application observations](measurements.json)

## Full ontology loads

The first four rows use the 20260912 Universal Ontology documents.
The other six use the original OWL sources behind WebVOWL’s packaged chooser examples.
The import column counts distinct pinned documents in the mapped closure.
Time is the median of five warm public loads, in milliseconds.
Memory is the median OS peak resident set across three fresh cold worker processes, in MiB.
A qualified timing passes the harness checks for equivalent work.
Diagnostic rows retain both measurements.
Java has one fresh performance series per root, shared by all four JS profile and parsing-mode configurations.
[Case definitions and pinned inputs](../../../util/owlapi-reference/comparison-fixtures.json)

| Ontology          | Imports | Java ms | JS Java profile ms | JS Normative ms | Java MiB | JS Java profile MiB | JS Normative MiB | Timing qualification |
| ----------------- | ------: | ------: | -----------------: | --------------: | -------: | ------------------: | ---------------: | -------------------- |
| ISO/IEC 11179-3   |       1 |    48.0 |               56.3 |            65.7 |      155 |                 122 |              123 | Both qualified       |
| UO Reference Data |       2 |    69.2 |              146.3 |           167.9 |      220 |                 133 |              133 | Both qualified       |
| UO Core           |       5 |    86.2 |              190.8 |           217.5 |      243 |                 141 |              139 | Both qualified       |
| UO Extended       |       6 |    97.6 |              253.2 |           278.5 |      283 |                 170 |              202 | Both qualified       |
| FOAF              |       0 |    10.9 |                8.1 |             9.1 |      128 |                  97 |               99 | Diagnostic for both  |
| GoodRelations     |       0 |    23.9 |               16.9 |            19.6 |      133 |                 104 |              105 | Both qualified       |
| MUTO              |       0 |     6.3 |                5.3 |             4.8 |      119 |                  92 |               92 | Both qualified       |
| OntoViBe          |       1 |    19.5 |                6.9 |             7.8 |      131 |                  92 |               92 | Normative diagnostic |
| PersonasOnto      |       1 |    14.7 |               13.3 |            13.2 |      131 |                  98 |               99 | Both qualified       |
| SIOC              |       0 |    11.0 |                9.7 |            11.1 |      129 |                  98 |               99 | Normative diagnostic |

For Universal Ontology, warm JS times fell 35–36% under the Java profile and 28–35% under Normative v1 compared with the pre-change checkout on this host.
Those measurements used the same ontology bytes, profile, import maps and repetition counts.
The pre-change worker supplied decoded text.
The current worker streams supported syntaxes, so the percentages include that transport change.
The comparison spans two executions and a checkout-to-package transition, so the observed gain includes run-to-run variation.
Java still completed the four UO loads in 48.0–97.6 ms.
The Java-profile JS times were 1.17–2.59 times Java’s.
Among all ten compatible roots and both profiles, JS peak memory was 21–43% lower than Java’s.
Of the six WebVOWL source ontologies, 5 had longer Java-profile JS medians than in the pre-change sample, by 0.2–2.0 ms.
GoodRelations moved from 22.9 to 16.9 ms.
FOAF and OntoViBe also gained axioms in this profile.
The interactive report includes the cold times, individual trials, strict refusals and diagnostic pairs.
[Pre-change measurements from the same host](https://github.com/Hadden-Industries/owlapi/blob/1ca4e14fc97b0148225f967edc8fc6ebfb5cfe38/docs/performance/ontology-load-profiling/measurements.json) · [All measured configurations](../java-js-comparison/index.html)

## Structural and behavioral results

| Ontology | Java and Java-profile JS                                                                                                                                       | Normative v1                                                                |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| FOAF     | 551 axioms. Six properties retain object-property domains. The axiom placing `foaf:name` below `rdfs:label` is an annotation-subproperty axiom.                | 551 axioms, with seven ground axioms exclusive to each model.               |
| OntoViBe | 217 root axioms. The detached self restriction contributes a literal annotation on an anonymous individual. The root and its imported module match separately. | 216 root axioms. The disconnected annotation is absent. The module matches. |
| SIOC     | 634 axioms. Both `sioc:delivered_at` and `sioc:read_at` retain object-property domains.                                                                        | 634 axioms. Both domain axioms use data properties.                         |

For all three Normative loads, the full root model, any mapped member models, public load observations and diagnostics were checked against the pre-change source.
They matched.
In FOAF, Java leaves one statement unparsed, `foaf:maker owl:equivalentProperty dcterms:creator`.
The Java-profile models agree, but that residual prevents the harness from qualifying the workloads as equivalent for speed.
The other Normative timing qualifications in the table reflect their structural differences.
[Behavior profile contract](../../compatibility/behavior-profiles.md)

The strict rows use the corpus’s common Java baseline with native `setStrict(false)`.
Strict JS loaded the four UO roots, GoodRelations and MUTO under both profiles.
It refused FOAF and SIOC for conflicting property categories, OntoViBe for an unconsumed RDF statement, and PersonasOnto for multiple ontology headers.
These rows measure strict JS behavior against the recorded native configuration.
A native strict-versus-strict claim requires a separate Java strict run.
[Shared harness methodology](../../../util/owlapi-reference/README.md)

## Where full-load time goes

An API call against an existing model skips the work that dominates these UO loads.
The loader parses and indexes each document in the import closure, determines entity roles, reconstructs OWL axioms and publishes the completed ontologies.
In separate V8-instrumented runs of the Java-compatible profile, RDF/XML syntax processing occupied 47–49% of UO warm load time, OWL reconstruction 38–39%, and preparation 11–12%.
The small remaining share includes the manager, Turtle imports and other stages.
On OntoViBe, Turtle syntax processing occupied 41%.
On PersonasOnto, the OWL/XML parser occupied 74%.
Java Flight Recorder also located work in XML reading, RDF mapping and OWL model construction.
JFR stack samples and exclusive V8 wall-time intervals have different denominators.
[Profiles, phase intervals, samples and ranked frames](measurements.json)

The JS loader now accepts acquired UTF-8 bytes directly and streams suitable RDF/XML and Turtle sources.
Compact RDF graphs reuse bounded integer arrays to preserve match order and graph-local identifiers for private lookups.
Each graph allocates rank storage lazily, up to 4 MiB, and uses the existing lookup above that budget.
Reified subclass analysis is cached per target, and RDF/XML attribute scanning advances from the preceding token.
The public loader tests cover RDF terms, annotation groups, configured limits and iteration order.
[Compact RDF graph](../../../internal/rdfjs/compactRdfGraph.js) · [Sparse-set algorithm](https://research.swtch.com/sparse) · [N3 dictionary-backed store](https://rdf.js.org/N3.js/docs/N3Store.html)

## What the WebVOWL user opens

The four UO menu items invoke the pinned WebVOWL production worker’s `open-owl-model` operation.
The comparison used the locked `0.1.0-rc.3` dependency and the measured OwlAPI source.
Each dependency choice used a fresh Node worker.
The following values are medians of three repeat opens after its first open.
The inspection check compares the actual ordered records and occurrences from all four opens per dependency.

| UO ontology       | Locked completion ms | Current source completion ms | Locked preview ms | Current source preview ms | Inspection |
| ----------------- | -------------------: | ---------------------------: | ----------------: | ------------------------: | ---------- |
| ISO/IEC 11179-3   |                  513 |                          310 |               494 |                       293 | Equal      |
| UO Reference Data |                 1371 |                          895 |              1329 |                       854 | Equal      |
| UO Core           |                 1809 |                         1226 |              1740 |                      1154 | Equal      |
| UO Extended       |                 2487 |                         1649 |              2371 |                      1545 | Equal      |

The six other menu items open packaged Canonical VOWL data.
They bypass raw OWL parsing when selected in the chooser.
Their raw-source timings above apply to conversion or regeneration.
These application measurements cover the pinned worker code in Node with in-memory input.
Browser paint, network acquisition, worker transfer and interactions fall outside that boundary.
[WebVOWL chooser](https://github.com/Hadden-Industries/webvowl/blob/785d6c6301e8df4303dbf57f7492e5df06f6705b/src/app/js/ui/ontologySuggestions.js) · [Worker operations](https://github.com/Hadden-Industries/webvowl/blob/785d6c6301e8df4303dbf57f7492e5df06f6705b/src/app/js/controller/canonicalVowlWorkerOperations.js)

## Replay

Use the repository’s Node and Java versions, one clean checkout, the adjacent WebVOWL checkout at its [contract pin](../../release/owl-contract-sources.json), and the shared hash-addressed cache.
For these observations the host was Windows x64, the CPU was an Intel Core i9-12900K, Node was 26.13.1 and the JDK was Temurin 25.0.5.1+2-LTS.
Java used `-Xmx2048m`, Node used `--max-old-space-size=2048`, and the primary corpus campaign used a 4096 MiB Windows process-tree budget.
The installed JS tarball has SHA-256 `d0854db1a14fc9da58375d30665c522faf6eb2f8fcdd8514bf582f4e493259b6`.
CPU attribution ran separately using source at that same commit, V8 sampling at 500 µs and JFR sampling at 2 ms.
Both the load samples and CPU workers reported zero network attempts.
[Protocol and execution identities](../java-js-comparison/evidence/index.json) · [Node Inspector](https://nodejs.org/api/inspector.html#cpu-profiler) · [JDK Flight Recorder](https://inside.java/2025/06/03/new-jfr-jdk25/)

Prepare, run and verify the ten roots in one `paired-corpus` attempt, then update the corpus report from that attempt.
Use a fresh attempt name and output directory for replay.
The verification output retains per-case mismatches and refusals as observed outcomes.
Rebuild the HTML without measurements using `npm run report:java-js -- --check` to verify the tracked artifact or `npm run report:java-js` to render it.
[Detailed promotion procedure](../../../util/owlapi-reference/README.md)

```powershell
$roots = @('foaf', 'goodrelations', 'muto', 'ontovibe', 'personasonto', 'sioc',
    'universal-ontology/iso11179-3', 'universal-ontology/reference-data',
    'universal-ontology/core', 'universal-ontology/extended')
$selection = $roots | ForEach-Object { '--input', $_ }
$jdk = 'C:/Program Files/Eclipse Adoptium/jdk-25.0.5.10002-hotspot'
$attempt = 'chooser-replay'
$common = @('--suite','paired-corpus','--scenario','direct-load','--imports','mapped',
    '--measure','structure,behavior,performance','--attempt',$attempt,'--packed',
    '--java-home',$jdk,'--memory-budget-mib','4096','--node-heap-mib','2048','--java-heap-mib','2048')
npm run compare:java-js -- prepare @common @selection
npm run compare:java-js -- run @common @selection --offline
npm run compare:java-js -- verify @common @selection --offline
npm run report:java-js -- update --from ".release/java-js-comparison/runs/$attempt"
$runner = 'util/owlapi-reference/profiling/ontology-loads.mjs'
$out = ".release/java-js-comparison/$attempt-profiles"
node $runner --part profile --jdk $jdk --output "$out/cpu.json"
node $runner --part application-source --only H1,H2,H3,H4 --output "$out/web-source.json"
node util/owlapi-reference/profiling/results.mjs $out "$out/measurements.json"
```
