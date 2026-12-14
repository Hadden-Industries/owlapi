# Ontology load optimization studies

[Performance results](performance-results.md) · [Compare builds](owlapi-performance-and-compatibility.html#versions) · [Original qualification report](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md)

The [13 December study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/preserve-role-comparison.md) compared two source builds with the published npm package.
The experiments below tested individual optimizations.
Each link opens the original study at its measured edition.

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
