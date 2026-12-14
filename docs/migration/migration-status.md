# Migration status

## Use OwlAPI 0.1.0

Start with the [migration guide](0.1.0-java-api-parity.md) to update your dependency, select a behavior profile and check import resolution and storage.
The npm alias preserves existing `owlapi/*` imports.
The [release notes](../../CHANGELOG.md#010) describe changes since the prereleases.

## Verify an integration

- Look up package members and their Java equivalents in the [API reference](../../API.md) and [Java compatibility inventory](../compatibility/java-api-surface.md).
- Check the [installed OWL contract](../compatibility/installed-owl-contract.md) for the producer’s tests of the public calls used by Universal Ontology and WebVOWL.
- Compare actual ontology loads and API workloads with the [shared-harness report](../performance/owlapi-performance-and-compatibility.html).
  The [chooser study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-profiling/README.md) covers the UO roots and WebVOWL examples.
- For standards conformance, the [W3C RDF-to-OWL classification](../conformance/generated/w3c-owl2-rdf-to-owl.json) records the required documents, successful reconstructions and governed strict rejections.
- Universal Ontology verifies its generation pipeline and WebVOWL verifies its application before each adopts a new package.

## Historical Phase 18 snapshot

The ingestion programme delivered the standalone library and its syntax adapters.
The [parser migration lessons](lessons/README.md) retain format-specific decisions, and the [0.1.0 roadmap](../plans/2026-10-29-0.1.0-release-reconciliation.md) records the release work.
The phase-by-phase test counts and original WebVOWL differential results are available in the [migration checkpoint](https://github.com/Hadden-Industries/owlapi/blob/6759cc6264a5f4225131ba1a659b47cb9768c67d/docs/migration/migration-status.md#historical-phase-18-snapshot).
