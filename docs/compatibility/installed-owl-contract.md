# Installed OWL interface qualification

The producer installs the candidate tarball and exercises the OwlAPI calls used by Universal Ontology and WebVOWL.
Use this contract to check package behavior at those interface boundaries.
For results on the consumers’ actual ontology documents, use the [shared-harness report](../performance/owlapi-performance-and-compatibility.html) and the [Universal Ontology and WebVOWL results](../performance/performance-results.md#universal-ontology-and-webvowl).

## Inventory and independent oracles

The [consumer source selection](../release/owl-contract-sources.json) identifies the exact Git snapshots and reviewed files.
It includes WebVOWL’s cached input selection, source acquisition, catalogue loading and materialization client.
The installed checks cover format detection, missing-base diagnostics, import suppression, byte and import-count limits, and the public error details an application can inspect.

The [named assertions](../../test/consumers/owl-contract/public-model-cases.js) cover ten package or operation groups and 60 public model-field cases.
Each model-field check supplies its own input operands and expected result.
Node, browser document and dedicated worker checks also exercise the relevant public interfaces in their own environments.
Application deployment and adoption are verified by the two consumers.

| Committed consumer seam                                                                             | Producer obligation and oracle                                                                                                                                                                          | Owning native assertion                                                                                 |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| UO materialization/build entry points; VOWL loading                                                 | Native public exports, identity and alias resolution from the installed candidate, supported format names and typed exports                                                                             | public package exports and native installation identity                                                 |
| VOWL `modelBuilder.js`; UO structural fingerprint and declaration reads                             | Kind, entity IRI, literal lexical form/datatype/language, annotation fields and structural identity; authored URNs and supplied handles                                                                 | public literal, annotation, entity and structural identity; 60 public model field cases                 |
| UO document loader/catalog mapper; VOWL loading and compatible loading                              | Actual graph documents and ontology identity, direct imports/axioms, frozen document/import context, format/configuration and public missing-import failure                                             | document graph, loader context, configuration and missing-import errors                                 |
| UO lossless-load checker; VOWL source evidence                                                      | Document diagnostics, source structure, RDF triple/header/unparsed/guessed-declaration metadata and declaration field shape; small authored RDF and existing preservation fixture                       | RDF parser metadata and retained source evidence; profile validity, uncertainty and parser preservation |
| VOWL profile policy                                                                                 | Real producer profile validity and uncertainty; independent declared structural expectations and retained lexical assertions in existing producer fixtures                                              | profile validity, uncertainty and parser preservation                                                   |
| UO collapse/writer/standalone verifier                                                              | Imports closure/provider/merger, identity and annotation changes, source/target getters, deterministic storage and unchanged-target failure; four authored closure documents and expected counts/axioms | imports closure, merger, ontology changes and storage failure contracts                                 |
| WebVOWL `canonicalVowlSourceAcquisition.js`, `canonicalInputSelection.js`, `webMcpToolContracts.js` | Public format key/media/extension metadata, positive bounded safe defaults and immutable caller configuration; independently authored registry and explicit custom limits                               | public format metadata and acquisition-independent loader configuration                                 |
| UO document loader; WebVOWL `importResolver.js`                                                     | Public missing/unloadable/resource/security error constructors, codes, native causes and supplied detail fields                                                                                         | public import, resource and security error identity and details; graph loading failure                  |
| UO materializer prefix preservation; public writer configuration                                    | Manager-local immutable settings, copied RDF/XML prefixes, reserved-prefix rejection, configured save and reload; authored configuration and OWL fixtures                                               | manager-local immutable writer configuration and configured RDF/XML save                                |

The installed rc.2 API assertions also cover queries, changes, entity transformations, rendering, storage and profile checking.
The shared `test/import-closure/public-contract.js` specifies independent OWL structures and failure expectations and also runs in producer browser modes.
Its closure fixture includes shared/cyclic relationships, annotation changes, identity changes, deterministic serialization and non-representable storage.

Projection, annotation selection, UO losslessness policy, remote retries, atomic publication and application deadlines are excluded from the oracles.
Factory shape assertions supplement parser/Java conformance; they do not claim that every syntax can produce every shape.

## Pinned consumer-source admission

The committed source selection governs package qualification, CI evidence reuse and release preflight.
Edit the commit and reviewed tree/blob bindings only in [the source configuration](../release/owl-contract-sources.json); every executable reader and test uses that one definition.

Commit values in dated decision records below are historical observations and are not additional settings.
Each acquisition reads those exact commits and their complete native Git trees, then verifies the configured root tree, reviewed interface file/blob identities and source digest.

The report preserves every configured identity; `defaultBranch` records review provenance and does not select a moving branch.
Missing or substituted pinned source fails admission without falling back to a branch head or another revision.

The bounded scopes cover UO's `scripts/ontology` and its three relevant entry points, VOWL's `packages/vowl/src/owl`, and the consumer package manifests.
WebVOWL also uses the public format and error APIs at four application call sites and in cached source acquisition, OASIS catalogue loading, and the materialization client under `src/ontology-loading`.
Production imports were checked at the immutable SHAs with native Git search; consumer tests, historical migration generators and notice tooling are not runtime interface oracles.

The installed loader probe covers local documents without a retrieval IRI, automatic XML format selection, and missing-base diagnostics from OWL/XML and multiline RDF/XML.
It checks base resolution with remote imports suppressed and the resource details returned at the import-count and input-byte limits.
The error probe distinguishes a missing import with a transport cause from one with an HTTP status.
Catalogue and materialization size failures use the existing `ResourceLimitError` contract.

A proposed pin update requires review of edited interface files, removed/new adapter files and new interface subdirectories.
A changed consumer algorithm does not justify a new producer assertion.
Review may refresh only source bindings when all supported interface obligations remain covered.

No automatic baseline updater or success-map generator exists.
Consumer branch movement, including manifest-only changes, leaves qualification inputs unchanged until an explicit reviewed configuration update advances the pins.

After an update, obtain candidate qualification against the selected commits; a receipt from a different commit is inadmissible even when its interface blobs match.
Compatibility evidence covers this selected baseline, not later consumer changes.
Relevant future entry points outside these seams require explicit inventory expansion.

Transport permits only the fixed public GitHub API repositories and native metadata/commit/tree paths, no branch-ref lookups, redirects or archives.
Its shared bounds are 32 requests, 60 seconds, 4 MiB per response and 16 MiB total.

Truncated trees, non-ordinary interface files, invalid UTF-8 and unavailable reads fail closed.
The optional workflow read token stays at the fixed API origin and is cleared from installed semantic test and installation child environments.

## Candidate and execution evidence

Native candidate bundle verification precedes a unique isolated npm installation with lifecycle scripts disabled.
The candidate is installed under the actual `owlapi` dependency name; the suite imports its public root/subpaths and checks real resolution and package identity.
Producer network guards run before any candidate import.
Cleanup removes only the tool-created installation.

The Node test runner's custom reporter records actual native pass/fail events, names, skip/todo state and failure details.
A successful qualification requires the exact registered assertion sequence once, with no missing, failed, skipped, pending, duplicated or unregistered assertion.

Raw `native.ndjson` is retained even for semantic failures.
Successful `qualification.json` requires a fresh empty output directory and binds package/tarball, same-run artifact ID/digest, workflow/run/producing attempt/commit, source snapshots, fixture/inventory and native report digest.
The coverage command reads and validates both files.

CI qualification schema/policy version 4 replaces the historical `webvowl` check with `owl_contract` and `CI / installed OWL contract`.
Old schema-3 verdicts cannot satisfy it.
The aggregate also compares the proof's candidate artifact with the retained candidate output.

Main reuse revalidates the configured consumer pins before admission; different pins require fresh qualification, while moving consumer branches do not invalidate evidence.
The exact-base reader has the same guard but currently has no production caller; it does not authorize selective omission.
Partial reruns retain only bounded earlier successful producing attempts in the same authenticated run.
Selective omission remains unapproved.

Release uses identical assertions and native coverage.
Both canonical source jobs run the live pinned Java parity inventory and use released Java OWLAPI 5.5.1 to compare the [Universal Ontology fixtures](../../util/owlapi-reference/comparison-fixtures.json) through the shared ontology harness.
The retained candidate depends on that same-commit source qualification; the installed interface suite separately binds the exact retained tarball.

These producer semantic checks execute no UO materialization code or WebVOWL application code.
Publication preflight downloads the exact same-run proof by artifact ID with native digest enforcement, compares its tarball and execution identity, validates raw assertions, and revalidates the configured consumer pins.

Release evidence schema 4 retains that producer proof and requires the installed-contract job; old schema-2/3 assets remain readable as historical evidence and cannot satisfy current producer finalization.
Historical schema-4 reading validates its recorded inventory and bindings, so later fixture or reviewed-source changes do not invalidate an immutable archive.
New evidence construction and current finalization still require the current oracle.

## Active release policy and recovery

`producer-release-policy.json` splits all active mixed requirements.
Its deterministic `producer-gates.json` projection gives revised obligations new IDs and digests, replaces the Phase 21 checkpoint's application dependency with installed producer proof, and preserves rights, package/dependency/material, security, registry/byte identity, signed API ancestry and pinned UO-origin producer corpus/Java obligations.
Entirely application-owned dependency and bundle acceptance is retired from producer requirements.

The original plan catalogue, `gates.json` projection and historical reports are preserved.
No old application PASS is relabeled as new producer evidence.
Requirement-ledger inspection selects definitions by the recorded registry byte digest and verifies each requirement digest.
If an older definition snapshot is unavailable locally, supply the retained `--definitions` file; current IDs never alias retired IDs.

The separate reconciliation workflow is retained solely for its previously authorized unscoped alpha recovery.
Current scoped publication control has `reconciliation: null` and grants it no authority.
Scoped recovery uses the existing authenticated same-run failed-job rerun path, retaining original successful producing/publication attempts; it does not regenerate or relabel alpha evidence.

An owner dispatch of `release.yml` with `qualification_only=true` runs the producer qualifications on the exact captured branch.
Publication preflight, release environments, tag acceptance, npm publication, registry publication readback and GitHub release mutation jobs are excluded.

Ordinary release mode continues to require current protected main and the existing publication controls.
This mode exists for publication-free hosted validation of the coordinated migration, not consumer monitoring.
GitHub's documented branch dispatch and Boolean input semantics are the underlying native controls.

Rollback is one coordinated ordinary revert of runner/inventory, workflows, readers/writers and active producer policy.
Restore matching protocol versions and obtain fresh candidate qualification; do not rewrite historical evidence.
Configured consumer-pin mismatch, unexplained public contracts, candidate mismatch, missing native proof or surviving downstream prerequisite requires repair and requalification, never a fabricated success or ordinary waiver.

## Decision basis

Updates to the pinned consumer sources add an assertion when a newly used public behavior lacks coverage.
Earlier source selections and their acceptance records remain available at their original revisions.
[Consumer source selection](../release/owl-contract-sources.json) · [Release operations](../release/staged-operations.md)
