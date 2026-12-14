# OwlAPI performance results

**[Open the detailed report](owlapi-performance-and-compatibility.html)** for JavaScript version comparisons and results against Java OWLAPI 5.5.1.
On GitHub, choose **Download raw file** and open the HTML in your browser.
The summaries, sortable tables and version selectors work offline in a modern browser with JavaScript enabled.
Choose **Load individual rounds from GitHub** for the five readings behind each median, or **Load trials from GitHub** inside a timing or memory row.
The report fetches data only on request and verifies it against the selected Git revision.
For a copy with the readings included, [export the complete report](performance-report-maintenance.md#rebuild-or-export).

## What changed since 0.1.0?

The [JavaScript versions table](owlapi-performance-and-compatibility.html#versions) opens with **npm 0.1.0** as the baseline and **0.2.0 source `05c66702`** as the comparison.
Both ran on eight documents under two profiles on 13 December 2026.
The host was busy.
The two series started in opposite orders.

| Measure                     | Lower in both series | Higher in both | Changed direction |
| --------------------------- | -------------------: | -------------: | ----------------: |
| Median load time            |                    5 |              4 |                 7 |
| Median sampled peak JS heap |                   10 |              6 |                 0 |

**GoodRelations** took 67–75% less time under Normative v1 and 34–45% less under the Java-compatible profile.
**Wine** under the Java-compatible profile took 26–49% more time and used 24–25% more sampled heap.
The results describe these builds and inputs.
They cannot establish a release-wide speedup.

Choose **Baseline** and **Compare with** to change direction or compare either build with parent `8c0404cb`.
Choose a metric, then sort by **Profile**, **Mode** or either series.
Both 0.2.0 entries are source revisions.
The [study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/preserve-role-comparison.md) identifies the release archive and the checks for equivalent output.
The [later proof counts](../plans/2026-12-13-preserve-role-publication.md#resource-and-performance-gates) for `74b729ee` measure synthetic work.
They cannot update the elapsed times or heap figures.

## Compare Java and JavaScript

| Question                                                | Report section                                                                                                                                                               |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Did the same ontology load and produce the same axioms? | [Structure](owlapi-performance-and-compatibility.html#structure) and [behavior](owlapi-performance-and-compatibility.html#behavior) include refusals and imported documents. |
| Which operation took longer?                            | [Timing](owlapi-performance-and-compatibility.html#timing) separates whole ontology loads from generated API workloads and cold calls from warm calls.                       |
| How much process memory did it use?                     | [Memory](owlapi-performance-and-compatibility.html#memory) measures peak working set. The version table measures sampled JS heap, which can miss short peaks.                |
| Which build and inputs were tested?                     | [Methods and coverage](owlapi-performance-and-compatibility.html#methods) identifies the builds and their measurement conditions.                                            |

Match the input and imports, [behavior profile](../compatibility/behavior-profiles.md), parsing mode, output, clock, runtime and limits before comparing.
A Java-compatible profile still runs in JavaScript.
One native Java series can serve several JS configurations.
A JS ÷ Java ratio of 1.2× means JS used 20% more.
Check the qualification reason before interpreting a diagnostic row.

## Universal Ontology and WebVOWL

The [three packed comparisons](owlapi-performance-and-compatibility.html#version-packed) used a locally packed 0.1.0 control whose loader code and locked runtime versions matched the release.
Its tarball differed from npm.
[UO Extended](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md#uo-extended-with-bounded-cpu-read-timing) took 13.8% less warm load time for `998ef9e3`.
[Reference Data and ISO/IEC 11179-3](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md#reference-data-and-isoiec-11179-3-load-comparisons) took 26.8% and 17.7% less for `fd2ea61b` by median paired ratio.
Each figure has its own comparison.
Adding the percentages would misstate the gain.

The [ten-ontology profiling study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-profiling/README.md) separates full loads, CPU profiles and opening a packaged visualization.
The [load and worker profiles](ontology-load-and-webvowl-worker-profiles.json) contain the observations and measurement protocol.
For individual optimizations, see the [ontology load studies](ontology-load-optimization-studies.md) and [RDF/XML trials](performance-report-maintenance.md#rdfxml-follow-on-diagnostics).

## Browser size and parser controls

The [browser bundle study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/packed-browser-cost.md) measured 25,115 additional gzip bytes in the initial load of a local 0.2.0 build versus a local 0.1.0 build.
The JSON-LD provider stayed lazy.
These are transfer bytes for those two archives.

Use the [parser regression protocol](performance-report-maintenance.md#run-a-parser-control) and the [JSON-LD worked example](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/jsonld-quad-budget/README.md) for controlled parser tests.
To inspect raw samples, reproduce the HTML, retrieve an older edition or publish new measurements, use [report maintenance](performance-report-maintenance.md).
