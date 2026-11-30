# OwlAPI documentation

OwlAPI loads OWL documents into a structural model that you can query, edit and save from Node.js or a browser.

[See the development cost estimate and supporting reports](development-investment.md).

## Start using OwlAPI

- [Install OwlAPI and load your first ontology](../README.md#install).
- [Choose a behavior profile](compatibility/behavior-profiles.md) for OWL processing or compatibility with released Java OWLAPI 5.5.1.
- [Look up a public API](../API.md), [check a parser or format](compatibility/parser-surface.md), or [configure RDF/XML output](compatibility/rdfxml-writer-configuration.md).
- [Upgrade from a prerelease or migrate from Java](migration/0.1.0-java-api-parity.md).
  The [0.1.0 release notes](../CHANGELOG.md#010) list the changes.
- [Find published versions and release assets](../README.md#release-status).

## Compare Java and JavaScript

**[Open the shared-harness report](performance/java-js-comparison/index.html)** for structural differences, load behavior, timing and memory.
Open the HTML in a browser.
On GitHub, use **Download raw file**.
From a checkout, the report also links directly to its recorded evidence.

| Question                                                     | Where to look                                                                                                                                                                                                                      |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does an ontology load and produce the same axioms?           | [Structural differences](performance/java-js-comparison/index.html#structure) and [behavioral differences](performance/java-js-comparison/index.html#behavior) include refusals and differences in imported documents.             |
| How much time or memory does an operation use?               | [Timing](performance/java-js-comparison/index.html#timing) and [memory](performance/java-js-comparison/index.html#memory) distinguish whole ontology loads from generated API workloads. Each row identifies its measured subject. |
| What happens on the Universal Ontology or WebVOWL examples?  | [Read the ten-ontology profiling study](performance/ontology-load-profiling/README.md) for per-root measurements, CPU profiles and WebVOWL worker results.                                                                         |
| Can an application observe a difference between JS profiles? | [Compare the profiles on tested ontologies](compatibility/behavior-profiles.md#profile-differences-on-tested-ontologies) for examples involving property roles, annotations and rules.                                             |

The corpus uses one Java performance series per ontology.
Check the measured JS subject before comparing rows across ontologies.
A checkout and an installed package have separate source identities.
API workloads exercise named operations under both JS profiles.
A qualified speed comparison passed the equivalent-work check.
Diagnostic rows retain the available measurements and give the reason for their classification.
[Check coverage and measured builds](performance/java-js-comparison/index.html#methods) · [Reproduce or refresh the report](../util/owlapi-reference/README.md#portable-comparison-report)

## Work with ontology documents

- [Read or write UTF-8 in chunks](../README.md#load-and-save-utf-8-bytes) and [set resource limits](../README.md#security-networking-and-resource-limits).
- [Inspect RDF parser metadata](compatibility/rdf-parser-metadata.md) to see unparsed statements and inferred roles.
- [Inspect or visit structural SWRL rules](compatibility/behavior-profiles.md#structural-swrl-rules).
- [Check OWL language profiles and retained source](compatibility/0.1.0-contract-scope.md#owl-profile-source-assessment).
- [Check the installed OWL contract](compatibility/installed-owl-contract.md) used by Universal Ontology and WebVOWL.

## Develop and verify OwlAPI

- [Set up a development checkout](../CONTRIBUTING.md#set-up-the-development-tools), [choose the Java toolchain](development/java-toolchain.md), and [run the Markdown and JSON checks](development/npm-scripts.md#check-and-format-files).
- [Find the parser regression protocol](performance/baseline.md) or [trace dependencies and select tests](dependency-graph-and-tests.md).
- [Review package governance](governance.md), [engineering conventions](engineering-conventions.md), or [architecture decisions](adr/README.md).
- [Transport release artifacts](release/artifact-transport.md), [stage or recover a release](release/staged-operations.md), and [verify registry availability](release/availability-policy.md).

### Contracts and evidence

| Record                                                                                                                                                                                                                       | What it defines                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [Capability matrix](compatibility/capabilities.json) and [Java API inventory](compatibility/java-api-surface.md)                                                                                                             | Supported operations, Java counterparts and omissions.                        |
| [Profile decisions](compatibility/java-api-parity-decisions.json) and [snapshot exceptions](compatibility/expected-differences.json)                                                                                         | Behavior contracts and the exceptions admitted by snapshot tests.             |
| [Comparison fixtures](../util/owlapi-reference/comparison-fixtures.json)                                                                                                                                                     | Ontology roots, import bindings and pinned inputs used by the shared harness. |
| [Resource budgets](performance/resource-budgets.json) and [parser fixtures](performance/benchmark-corpus.json)                                                                                                               | Loader defaults and independent JS parser regression controls.                |
| [Conformance suites](conformance/suites.json), [fixture classifications](conformance/classification-manifests.json), [RDF-to-OWL](conformance/rdf-to-owl-mapping.json) and [OWL-to-RDF](conformance/owl-to-rdf-mapping.json) | Standards coverage and supported mapping rules.                               |
| [Provenance](provenance/provenance.json) and [dependency governance](dependency-governance.json)                                                                                                                             | Source origins, dependency decisions and licence evidence.                    |
| [Producer release policy](release/producer-release-policy.json) and [release gates](release/producer-gates.json)                                                                                                             | Required qualification and evidence for an individual release candidate.      |

The [implementation plan](implementation-plan.md), [migration records](migration/migration-status.md) and [parser migration lessons](migration/lessons/README.md) document the extraction from WebVOWL and the decisions behind the library.
The [rc.1 publication record](provenance/releases/0.1.0-rc.1/publication-status.md), [rc.2 programme](plans/0.1.0-rc.2-java-parity.md) and [0.1.0 roadmap](plans/2026-10-29-0.1.0-release-reconciliation.md) preserve their respective release contexts.
