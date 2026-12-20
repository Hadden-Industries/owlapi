# Ontology load optimization studies

[Performance results](performance-results.md) · [Compare builds](owlapi-performance-and-compatibility.html#versions) · [Original qualification report](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md)

The [13 December study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/preserve-role-comparison.md) compared two source builds with the published npm package.
The experiments below tested individual optimizations.
Each link opens the original study at its measured edition.

## Reading the Java RDF and XML measurements

The [event-loop samplers](../../util/benchmarkSampling.mjs) record three intervals for each operation.
The [benchmark policy](parser-benchmark-policy.json) still evaluates the original wall time and sampled peak heap.

| Field             | Boundary                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `operationMs`     | From the start of the operation until its promise settles successfully.                          |
| `postOperationMs` | From that point through the final timer turn and sampler cleanup, including JSON-LD's heap read. |
| `wallMs`          | The original end-to-end interval, including both parts.                                          |

Use the per-run intervals when investigating a slow load.
[Node timers](https://nodejs.org/api/timers.html#settimeoutcallback-delay-args) can fire later than requested.
This can account for most of a short sample even when the operation itself took only a few milliseconds.
Each reported median comes from its own column, so the two component medians need not sum to the wall-time median.
Older samples contain only the combined time.
Heap-only samplers have no final timer turn and keep their original fields.
Keep [V8 heap observations](https://nodejs.org/api/process.html#processmemoryusage) separate from measurements of live objects after collection.

Two controls help distinguish XML and mapping costs.

- Use the same RDF/XML input in both profiles.
  A DTD can supply [default attributes and normalization](https://www.w3.org/TR/REC-xml/#attdecls) even on a tag with no entity reference.
  The [streaming preparer](../../internal/parsing/xml/xmlPreparation.js) retains those checks, entity placement and the UTF-8 byte budget when handling unchanged text.
- Compare ordinary unannotated assertions with annotated, repeated and nested forms.
  [OWL structural equivalence](https://www.w3.org/TR/owl2-syntax/#Structural_Equivalence) includes axiom annotations.
  The [Java admission path](../../internal/mapping/javaRdfAxiomAdmission.js) checks fixed-shape assertions in the structural set.
  It keeps construction identities for nested values and redispatch.
  Verify complete models and annotation replacement before comparing costs.

## Guarded measurements

The [controlled comparisons](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md#guarded-measurements) identify the package pair, clock, worker count and cold peak working set for each workload.
The interval for an isolated change can include equal times even when the change removes allocations.
See also the [model-building and structural hashing experiments](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md#model-building-and-structural-hashing).

## IRI resolver prototype

The [resolver study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md#iri-resolver-prototype) distinguishes replaying individual IRI calls from measuring an entire load.
The latter includes parsing, RDF reconstruction and building the model.
The isolated ratio cannot be applied to those stages.

## Saxes attribute processing prototype

The [single-attribute study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md#saxes-attribute-processing-prototype) covers the allocation count, model checks and warm-load ranges.
The [delivery decision](../adr/0016-rdfxml-performance-delivery.md) identifies the exact patch and verification files.
The [follow-on experiments](performance-report-maintenance.md#rdfxml-follow-on-diagnostics) used different source trees and warm-up counts.
