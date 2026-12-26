# OwlAPI implementation inventory

**26 December 2026** · [Source at 1722b82a](https://github.com/Hadden-Industries/owlapi/commit/1722b82a116125985527f88a4409b11bea3f71a3) on `oh-one-oh-plus`, with local planning amendments and the untracked measurement draft included separately.

The Java-compatible reader recovered all 49 missing annotation variants.
All 89 Java-compatible roots matched structurally.
**The warm load comparison against 0.1.0 remains open.**
Six optimization candidates were assessed and dropped.
The [current package](../../package.json) declares 0.2.0.
The [support record](../release/support-designation.json) identifies 0.1.0 as stable.

[Priorities](#what-to-do-next) · [Open work](#open-work) · [Local qualification](#local-qualification) · [Delivered](#delivered) · [Superseded](#superseded) · [Supporting records](#supporting-records) · [Coverage](#coverage-and-limits)

## What to do next

1. **Finish the speed comparison.**
   Follow [slice 147](2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md#slice-147--qualify-the-integrated-reader).
   Compare the repaired reader with tagged `v0.1.0` using each build’s own dependencies.
   Report warm manager load time by root and phase, separating the original 84 pairs from the expanded cohort.
   The 356 configurations at `783ca874` produced 216 diagnostic, 34 failed and 106 incomplete results across both profiles and modes.
   The 89 matches describe one mode.
   The report fix at `73d91c94` did not rerun them.
2. **Decide on the [measurement lifecycle](../designs/performance-measurement-lifecycle/design.md).**
   The draft gathers ten measurement questions from eight plans.
   If approved, start with the advisory rule and single-package runner, then saved comparisons.
   Its 28-case release set cannot close the full 356-configuration comparison alone.
   M-10 proposes retiring seven unavailable counters upon acceptance.
   The other nine questions still require evidence.
3. **Keep qualification separate from feature delivery.**
   Reconcile preserve-mode publication and Wine costs, platform defaults, paired performance and the exact installed candidate.
   Inspect [release policy](../release/producer-release-policy.json) before relying on hosted consumers or announcing a release.
   Local qualification does not establish human approval or current hosted settings.
4. **Check the W3C prerequisite independently.**
   Verify that WebVOWL uses the exact public package before starting the installed conformance harness.
   The parser fixtures alone cannot produce a submission.

## Where earlier plans meet

- **Preserve mode.**
  The slice 122 review led to the role and Wine plan.
  The grounded-supplier amendment then led to the publication correction.
  Keep the 320-load comparison (M-1) separate from the Wine check (M-5).
- **Java traversal.**
  The public switch at `e39deda7` and package checks at `5e821fe1` settled the local implementation.
  A later storage test at `8097050c` exercises the deferred root on the public path.
  Its roster recorded 7,805 passes and one release-only skip.
  The earlier blocked observation retains its original status.
- **Performance.**
  The draft tracks traversal timing (M-2), the release comparison (M-3), installed RDF/XML (M-4), parser costs (M-6), paired corpus results (M-7), six API groups (M-8), platform defaults (M-9) and profiler coverage (M-10).
  Keep the source plans’ acceptance criteria until the proposed transfer is approved.
- **Publication.**
  The rc.1 foundation, rc.2 decisions, recovery and stable release are historical milestones.
  Running the integrated OWL contract once covers the producer scope of both October 6 documents.
  Application rollout remains separate.

## How to read the audit

Each row links a source document to one implementation, test, workflow or evidence record.
A short commit identifies a relevant checkpoint, which may predate later refinements.
“Partial” includes delivered features with outstanding measurements.
“Local only” means the named local checks are recorded for a specific build.
A later plan can inherit a requirement.
Count the requirement once, even when several documents describe it.

## Open work

| Document                                                                                                        | State    | Outcome and remaining work                                                                                                                                                                                           | Evidence                                                                                                           |
| --------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 12-24 · Measurement lifecycle (local draft)                                                                     | Proposed | The draft groups ten open measurements. Acceptance and file approvals precede implementation of the independent package runner, saved comparisons and release integration.                                           | [design.md](../../docs/designs/performance-measurement-lifecycle/design.md)                                        |
| [W3C conformance reports](w3c-test-conformance-reporting.md)                                                    | Deferred | Source fixtures exist. Confirm the exact public WebVOWL cutover first. The installed harness, complete ledger, EARL outputs and submission evidence are still missing.                                               | [w3cSource.test.js](../../util/conformance/w3cSource.test.js)                                                      |
| [10-28 · Java API performance](2026-10-28-remaining-java-api-performance-parity-implementation-plan.md)         | Partial  | The optimizations landed. AC-003 still needs paired results for six RDF groups. The measurement draft tracks them as M-8.                                                                                            | [performance-results.md](../../docs/performance/performance-results.md) · `bdaafa29`                               |
| [11-20 · Ontology corpus](2026-11-20-real-world-ontology-corpus-and-java-parity.md)                             | Partial  | The shared runner matched 18 models and eight closure serializations during migration. The workflow retains a shadow lane. Confirm protected enforcement separately.                                                 | [comparison-runner-migration.json](../../docs/compatibility/comparison-runner-migration.json) · `49dc7142`         |
| [11-24 · Peak memory and streams](2026-11-24-java-peak-memory-parity-and-stream-io-implementation-plan.md)      | Partial  | Streaming, compact graphs and buffered construction landed. Three comparable cases met peak objectives but missed time targets. Wider paired evidence remains open.                                                  | [compactRdfGraph.js](../../internal/rdfjs/compactRdfGraph.js) · `58791090`                                         |
| [12-01 · Ontology load benchmarks](2026-12-01-ontology-load-performance-and-benchmark-evidence.md)              | Partial  | The balanced runner, resource checks and source-through-load clock are in use. The full paired corpus and seven unavailable profiling counters still need a disposition.                                             | [comparison-job.mjs](../../util/owlapi-reference/comparison-job.mjs) · `73d91c94`                                  |
| [12-07 · RDF/XML load costs](2026-12-07-rdfxml-memory-for-speed-and-dependency-patches.md)                      | Partial  | The reader reuses terms and reduces repeated clock and XML work. Check the installed package before claiming the gain. The two dependency patches were evaluated separately. No upstream submission is claimed here. | [rdfXmlStreamPreparation.js](../../internal/parsing/rdfxml/rdfXmlStreamPreparation.js) · `01124191`                |
| [12-11 · Successor runtime and release](2026-12-11-post-0.1.0-runtime-and-release-remediation.md)               | Partial  | Parser, mapping and release checks landed, including the 0.1.0 known-issues note and 0.2.0 pilot projection. Full successor qualification, rights approval and publication remain separate.                          | [2026-12-11-owlapi-0.1.0-known-issues.md](../../docs/release/2026-12-11-owlapi-0.1.0-known-issues.md) · `1d9d275a` |
| [12-13 · Role recovery and Wine](2026-12-13-preserve-role-and-wine-performance.md)                              | Partial  | The role work continued through slice 132. Later XML changes avoid unnecessary entity scans. The paired Wine measurement, conditional storage decision and integrated report still need reconciliation.              | [ontology-load-optimization-studies.md](../../docs/performance/ontology-load-optimization-studies.md) · `a85b7930` |
| [12-13 · Preserve-mode publication](2026-12-13-preserve-role-publication.md)                                    | Partial  | The reader reconciles dependent proofs before publishing. Measure the signed correction against its parent with the prescribed 320 loads and retain the independent acceptance checks.                               | [preserveRolePublicationWork.test.js](../../model/preserveRolePublicationWork.test.js) · `d9de07e9`                |
| [12-22 · RDF annotations and load speed](2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md) | Partial  | The repairs restored 49 variants. Six optimization candidates were assessed and dropped. Slice 147 still needs the warm load comparison by root and phase against tagged 0.1.0.                                      | [javaRdfAxiomSettlement.test.js](../../internal/mapping/javaRdfAxiomSettlement.test.js) · `1722b82a`               |

## Local qualification

| Document                                                                           | Outcome and remaining work                                                                                                                                                                                                                             | Evidence                                                                                                                     |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| [11-25 · Scoped SWRL](2026-11-25-scoped-swrl-structural-parity.md)                 | Local Java-profile qualification covers 77 rule occurrences across CLO, FOVT and VBO. Its result is specific to those inputs and that edition.                                                                                                         | [2026-11-26-scoped-swrl-qualification.json](../../docs/compatibility/2026-11-26-scoped-swrl-qualification.json) · `c6f22f89` |
| [12-15 · Java RDF traversal](2026-12-15-java-rdf-traversal-implementation-plan.md) | The compatible reader is active and locally qualified. The [deferred-root regression](../../internal/storage/rdfStorageSwrlLookup.test.js) at `8097050c` covers both writers. Keep formal package qualification, host timing and platform checks open. | [javaRdfTraversal.js](../../internal/mapping/javaRdfTraversal.js) · `5e821fe1`                                               |

## Delivered

Delivery applies to the agreed repository scope.
Releases, external adoption and later requalification have their own evidence.

| Document                                                                                                         | Outcome and remaining work                                                                                                                                                           | Evidence                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| [rc.2 Java parity](0.1.0-rc.2-java-parity.md)                                                                    | The selected parity work shipped in rc.2. The later stable release supersedes the October registry snapshot.                                                                         | [rc2ParityEdges.test.js](../../util/rc2ParityEdges.test.js) · `88d9525c`                                   |
| [09-29 · CI reuse](2026-09-29-ci-verification-reuse.md)                                                          | CI checks the lineage of a full run before reuse and falls back to full qualification. The original receipt format is historical.                                                    | [ci-qualification.mjs](../../scripts/ci-qualification.mjs) · `9142f9ea`                                    |
| [09-29 · Dependency consolidation](2026-09-29-security-and-dependency-consolidation.md)                          | PR 20 merged the dependency checks. The original staging paths and pending integration notes describe that rollout.                                                                  | [dependency-security.test.js](../../scripts/dependency-security.test.js) · `110df167`                      |
| [10-01 · DL and KRSS1 source](2026-10-01-dl-krss1-source-preservation.md)                                        | PR 26 preserved DL source forms and added explicit rejection of unsupported KRSS1 right identity, with public parser checks.                                                         | [dl-krss1-source-preservation.md](../../docs/compatibility/dl-krss1-source-preservation.md) · `3097c6af`   |
| [10-02 · RDF consumer compatibility](2026-10-02-rdf-consumer-compatibility.md)                                   | Producer tests cover RDF reconstruction and metadata. Application adoption requires separate consumer evidence.                                                                      | [rdfConsumerCompatibility.test.js](../../model/rdfConsumerCompatibility.test.js) · `e90aa883`              |
| [10-03 · Input-aware CI](2026-10-03-ci-input-aware-qualification.md)                                             | CI uses full-run lineage. Selective execution remains off and the current Java reference policy disables reuse.                                                                      | [java-reference-state.mjs](../../scripts/java-reference-state.mjs) · `b361bedf`                            |
| [10-05 · Profile defaults and cost](2026-10-05-profile-performance-and-default-behavior-repair-plan.md)          | Profile checks support an optional deadline and revised scheduling. WebVOWL behavior is outside this repair.                                                                         | [profileDeadline.test.js](../../profiles/profileDeadline.test.js) · `f07ec976`                             |
| [10-06 · Installed OWL contract](2026-10-06-installed-owl-contract-qualification.md)                             | PR 47 integrated package qualification against the installed OWL contract.                                                                                                           | [qualify-owl-contract.mjs](../../scripts/qualify-owl-contract.mjs) · `c6745a4a`                            |
| [10-12 · Architecture hardening](2026-10-12-dependency-cruiser-architecture-hardening-plan.md)                   | The dependency graph now checks architectural boundaries and reports violations.                                                                                                     | [dependency-graph.test.js](../../scripts/dependency-graph.test.js) · `e9adc821`                            |
| [10-12 · Dependency Cruiser](2026-10-12-dependency-cruiser-implementation-plan.md)                               | PR 73 integrated the graph. The project retained full testing and added ordered JSON identity checks.                                                                                | [dependency-graph-and-tests.md](../../docs/dependency-graph-and-tests.md) · `20426357`                     |
| [10-13 · Java behavior profiles](2026-10-13-java-compatible-api-behavior-implementation-plan.md)                 | The nine slices merged. Callers can select the Java profile explicitly. The normative profile remains the default.                                                                   | [behavior-profiles.md](../../docs/compatibility/behavior-profiles.md) · `957deb38`                         |
| [10-14 · JSON Quality](2026-10-14-owlapi-json-quality-adoption-implementation-plan.md)                           | The root dependency, lint and format commands replaced the isolated installation.                                                                                                    | [run-json-quality.mjs](../../scripts/run-json-quality.mjs) · `7c751495`                                    |
| [10-29 · 0.1.0 release](2026-10-29-0.1.0-release-reconciliation.md)                                              | The rc.3 and stable tags followed this roadmap. The repository records 0.1.0 as stable. Successor qualification is separate.                                                         | [support-designation.json](../../docs/release/support-designation.json) · `e2850685`                       |
| [10-29 · CI and release evidence](2026-10-29-release-and-ci-evidence-reuse.md)                                   | The release checks verify immutable artifacts and receipt origin. The original limits on cumulative SDK retry bytes and automatic registry label restoration remain documented.      | [verify-immutable-release.test.js](../../scripts/verify-immutable-release.test.js) · `9a6195ce`            |
| [11-01 · Release documentation](2026-11-01-release-documentation-freshness.md)                                   | Publication checks verify documentation against the candidate. A later commit alone cannot establish the historical review outcome.                                                  | [release-documentation.test.js](../../scripts/release-documentation.test.js) · `15a73508`                  |
| [11-05 · Markdown Quality migration](2026-11-05-markdown-quality-devdependency-migration-implementation-plan.md) | The root development dependency and probes replaced the isolated tool. The current manifest requires 4.0.1 or later.                                                                 | [markdown-quality.probes.mjs](../../scripts/markdown-quality.probes.mjs) · `55e8e956`                      |
| [11-13 · GitHub Actions](2026-11-13-github-actions-migration.md)                                                 | The workflows separate CI, release, reconciliation and maintenance. Live repository protections require a hosted check.                                                              | [release-reconciliation.yml](../../.github/workflows/release-reconciliation.yml) · `70bb9bb4`              |
| [11-18 · CI artifact promotion](2026-11-18-promote-qualified-ci-artifacts.md)                                    | The release path can reuse qualified CI artifacts or qualify afresh. Each candidate needs its own lineage.                                                                           | [stage-release.yml](../../.github/workflows/stage-release.yml) · `ec382f14`                                |
| [11-23 · Browser import maps](2026-11-23-owlapi-browser-import-map-integrity.md)                                 | Approval and admission now distinguish downloaded provider integrity from local package changes.                                                                                     | [reference-import-map-admission.mjs](../../scripts/reference-import-map-admission.mjs) · `d364db56`        |
| [11-26 · npm consumer dependencies](2026-11-26-npm-consumer-dependency-reconciliation.md)                        | Qualification now checks installed graphs and public consumer evidence, including recovery. Each release needs fresh proof.                                                          | [npm-production-graph.mjs](../../scripts/npm-production-graph.mjs) · `6e109b10`                            |
| [11-29 · November remediation](2026-11-29-owlapi-security-audit-remediation-implementation-plan.md)              | Changes across the 13 slices cover loader authorization, resource bounds and release evidence. This inventory does not renew any prior assurance.                                    | [nodeDocumentLoader.test.js](../../io/node/nodeDocumentLoader.test.js) · `a0197fed`                        |
| [11-29 · Portable comparison report](2026-11-29-portable-java-js-comparison-report.md)                           | The report now uses Git editions and exports offline. The old checkout layout is historical. Local archive disposal requires separate records.                                       | [performance-report-maintenance.md](../../docs/performance/performance-report-maintenance.md) · `ab29e814` |
| [12-08 · Fewer dependencies](2026-12-08-fewer-runtime-dependencies.md)                                           | Slices 016–024 replaced runtime providers for RDF, language tags, decoding and IRIs. The XML follow-up removed the last runtime dependency.                                          | [package.json](../../package.json) · `b996068e`                                                            |
| [12-09 · First-party XML](2026-12-09-first-party-xml-parsing.md)                                                 | The event reader and tree now serve XML literals and document readers. The package no longer needs a runtime DOM dependency.                                                         | [xmlTree.js](../../internal/parsing/xml/xmlTree.js) · `fb7d4f54`                                           |
| [12-11 · Git evidence inventory](2026-12-11-git-inventory-for-stored-evidence.md)                                | Pinned inventory, direct receipt links, offline transfer verification and edition-based guidance landed. The four steps landed in `f40734d2`, `373a39e4`, `7e525b52` and `01ed0fff`. | [comparison-report-git.mjs](../../util/owlapi-reference/comparison-report-git.mjs) · `01ed0fff`            |
| [Development dependencies](development-dependency-upgrade.md)                                                    | The Node 26 and development tool migration landed. Current runtime pins supersede the original candidate versions.                                                                   | [package.json](../../package.json) · `4859f2ef`                                                            |
| [Shared implementation](dry-principle-remediation.md)                                                            | PR 66 integrated common parser, runtime and tooling contracts. The plan’s XML bundle qualification remains scoped to the measured entries.                                           | [lexicalNames.js](../../internal/parsing/lexicalNames.js) · `b0102e23`                                     |
| [RDF/XML formatting](expose-configurable-rdfxml-formatting.md)                                                   | The supported writer settings, prefix controls and string typing option landed. Java options outside the agreed subset remain excluded.                                              | [owlOntologyWriterConfiguration.test.js](../../model/owlOntologyWriterConfiguration.test.js) · `8e6f2b46`  |
| [Phase 19C npm evidence](phase19c-npm-package-evidence-corpus.md)                                                | The corpus and offline verifier landed. Historical hydration counts do not qualify a later candidate.                                                                                | [release-corpus-producer.test.js](../../scripts/release-corpus-producer.test.js) · `b5d047d0`              |
| [Python 3.15](python-3.15-development-tools.md)                                                                  | Tooling and scanner setup moved to Python 3.15. Candidate and platform qualification still belongs to the corresponding runs.                                                        | [action.yml](../../.github/actions/setup-scancode/action.yml) · `8876bd43`                                 |
| [rc.2 finalization](rc2-finalization-recovery.md)                                                                | The one-off recovery completed. The two original unsuccessful attempts retain their original outcomes.                                                                               | [rc2-finalization-recovery.json](../../docs/release/rc2-finalization-recovery.json) · `ace33872`           |
| [Release availability](release-availability-policy.md)                                                           | Release stages now use bounded waits and durable approvals. Each release has its own availability checks.                                                                            | [release-availability.test.js](../../scripts/release-availability.test.js) · `b6168a4c`                    |
| [Scoped publication](scoped-npm-publication.md)                                                                  | The producer recorded publication of scoped rc.1, followed by rc.2, rc.3 and stable 0.1.0. Downstream adoption has separate owners.                                                  | [publication-status.md](../../docs/provenance/releases/0.1.0-rc.1/publication-status.md) · `2ac46864`      |

## Superseded

| Document                                                                             | Outcome and remaining work                                                                                                                                                | Evidence                                                                                               |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [09-29 · Python and Markdown tooling](2026-09-29-python-markdown-quality-tooling.md) | The original checks landed. Ruff was later retired. Python supports ScanCode and the root package now supplies Markdown Quality.                                          | [markdown-quality.probes.mjs](../../scripts/markdown-quality.probes.mjs) · `5b8adb9c`                  |
| [12-12 · Preserve-mode stabilization](2026-12-12-preserve-role-stabilization.md)     | Slice 122 changed role resolution. Review found three semantic problems and a work regression. The follow-up starts at slice 123 and carries the original checks forward. | [preserveRoleReplay.test.js](../../model/preserveRoleReplay.test.js) · `05c66702`                      |
| [Shared Markdown tooling](markdown-quality-centralization.md)                        | The shared contract landed. The November root dependency migration replaced the isolated archives.                                                                        | [.markdown-quality-execution.json](../../.markdown-quality-execution.json) · `ffbb3f39`                |
| [Phase 19D consumer split](phase19d-pre-registry-consumer-decoupling.md)             | The producer recorded pre-registry Git equivalence. Scoped publication replaced the temporary route. WebVOWL acceptance remains independently owned.                      | [pre-registry-git-equivalence.json](../../docs/release/pre-registry-git-equivalence.json) · `f3998db0` |

## Supporting records

These documents supply decisions, scope or checkpoints for other rows.
They do not add ten independent projects.

| Document                                                                                            | Outcome and remaining work                                                                                                                                       | Evidence                                                                                               |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [rc.2 baseline](0.1.0-rc.2-java-parity-baseline.md)                                                 | The accepted baseline defines the selected query and compatibility surface exercised by the rc.2 tests.                                                          | [rc2Queries.test.js](../../model/rc2Queries.test.js) · `88d9525c`                                      |
| [Locality bounds](0.1.0-rc.2-locality-work-bound.md)                                                | Locality has no default cap. Callers can supply a limit. This settles the earlier proposal for rc.2.                                                             | [locality.test.js](../../modularity/locality/locality.test.js) · `88d9525c`                            |
| [Profile differences](0.1.0-rc.2-profile-expected-differences.md)                                   | Profile regressions pin the allowed grammar differences for the rc.2 scope.                                                                                      | [profileExpectedDifferences.test.js](../../profiles/profileExpectedDifferences.test.js) · `1ab0d74b`   |
| [Storage differences](0.1.0-rc.2-storage-expected-differences.md)                                   | Native storage tests cover the accepted differences while retaining structural preservation checks.                                                              | [rc2Storers.test.js](../../internal/storage/rc2Storers.test.js) · `88d9525c`                           |
| [10-06 · Universal Ontology CI](2026-10-06-universal-ontology-consumer-ci.md)                       | PR 47 includes the UO fixtures in the same qualification. Generation and application adoption remain downstream responsibilities.                                | [owl-contract-sources.json](../../docs/release/owl-contract-sources.json) · `c6745a4a`                 |
| [10-14 · JSON Quality checkpoint](2026-10-14-owlapi-json-quality-adoption-implementation-status.md) | The October package pin is historical. The root manifest now requires JSON Quality 2.0.0 or later.                                                               | [package.json](../../package.json) · `7c751495`                                                        |
| [11-26 · npm evidence authority](2026-11-26-npm-audit-evidence-key-design-decision.md)              | The release evaluator implements the accepted first-rollout decision. Each operation still needs signed evidence.                                                | [release-audit-evaluator.yml](../../.github/workflows/release-audit-evaluator.yml) · `0bed49af`        |
| [11-29 · Java-only evidence](2026-11-29-java-only-structural-evidence-key-design-decision.md)       | The report supports separate Java observations. The tests establish behavior, leaving formal acceptance of the original proposal unconfirmed.                    | [run-profile-contract.mjs](../../util/owlapi-reference/run-profile-contract.mjs) · `896f7e63`          |
| [12-13 · Grounded role selection](2026-12-13-grounded-preserve-role-snapshot.md)                    | The reader now selects grounded suppliers together. Slice 132 follows those choices through publication, where the original selection alone proved insufficient. | [preserveRoleSelection.js](../../internal/mapping/preserveRoleSelection.js) · `74b729ee`               |
| [Java API foundation](java-api-parity-precondition.md)                                              | Phase 21 reconciled the rc.1 foundation. The selected rc.2 work follows in its own plan.                                                                         | [java-api-parity-decisions.json](../../docs/compatibility/java-api-parity-decisions.json) · `a42de172` |

## Coverage and limits

The 60 source documents comprise 59 tracked Markdown files and the local December 24 draft.
The local draft is `2026-12-24-performance-measurement-lifecycle-implementation-plan.md`.
This inventory excludes itself.
There are 3 September, 14 October, 13 November and 13 December dated documents, plus 5 rc.2 files and 12 other undated files.
Dates in the tables are month and day in 2026.

| Document disposition          |  Count |
| ----------------------------- | -----: |
| Delivered in the agreed scope |     33 |
| Local only                    |      2 |
| Partial                       |      9 |
| Proposed or deferred          |      2 |
| Superseded                    |      4 |
| Supporting records            |     10 |
| **Total**                     | **60** |

The audit compared the plans with the checkout, commit history, tests, workflows, local tags and available qualification records.
It did not rerun the suites or benchmarks, query live deployment settings, or verify another repository’s adoption.
Historical failures and candidate-specific exceptions remain attached to their original builds.
The [evidence retention guide](../development/evidence-retention.md) describes recovery of externally held results.
