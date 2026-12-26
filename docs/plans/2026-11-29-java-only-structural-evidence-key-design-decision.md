# Key design decision for comparing a later JavaScript result with a Java-only observation

**Supporting record · reviewed 26 December 2026.**
The report supports separate Java observations.
The tests establish behavior, leaving formal acceptance of the original proposal unconfirmed.
[run-profile-contract.mjs](../../util/owlapi-reference/run-profile-contract.mjs) · `896f7e63` · [Implementation inventory](implementation-inventory.md)

**Q3 · Original proposal for owner review · 29 November 2026 · OwlAPI `zero-one-zero` at `343a2e5717955e12f685b106818e25d5563fa451`**

**Recommendation · Option A.**
Commit what the shared harness observed and the references needed to repeat the operation.
A verified Java load, its counts and its resource measurements can appear immediately.
If JS supplies a model later, load the pinned Java input again in an untimed worker and compare the two models.
The report has no requirement to recover the bytes or checksum of the original Functional Syntax export.
[Portable report implementation plan](2026-11-29-portable-java-js-comparison-report.md#design-tree-for-owner-review)

## What the report actually consumes

| Report claim                                                     | Evidence the commit needs                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The engines matched, differed, or could not be compared          | The observed root and mapped-document verdicts, actual axiom/annotation differences or reason for a blocked comparison, behavior observations and diagnostics. Reference the case definition, exact input/imports, measured builds, settings, method and executions. |
| A particular time or memory value was observed                   | The original samples, units, measurement boundaries, host, limits and series identity. Keep the shared native series once. Calculate summaries and ratios from the recorded samples.                                                                                 |
| These inputs and this implementation can reproduce the operation | A reachable source revision, the released Java oracle/classpath, measured JS subject, pinned documents/import mapping, effective configuration and comparator revision. Compare recreated models with the shared structural comparator.                              |
| A particular file had specified bytes                            | An exact digest belongs to evidence whose contract concerns those bytes, such as a measured package, a benchmark input or a separately specified writer-output test. The corpus report makes structural claims about model exports.                                  |

The renderer authenticates the outer JS, native and performance JSON receipts, then uses their observations.
Its structure drill-down links to the native comparison and JS load records.
Across 1,566 distinct local targets in the final HTML, zero link to `.ofn` files.
The 664 selected native and JS receipts describe 542 model exports, with 294 distinct export digests.
None of those digests appears in the HTML.
The raw harness verifier does check the files registered by a live attempt.
Finish that verification while the files are in scratch, then project the observation fields into Git.
At migration, read the original receipts intact.
The portable records have their own schema and evidence links.
[Worker verification](../../util/owlapi-reference/compare-java-js.mjs) · [Native comparison worker](../../util/owlapi-reference/RunOntologyComparisonCase.java)

The report commit binds the four sections, their evidence and the renderer to one reviewable revision.
The source revision, measured package or checkout, effective dependencies and settings identify the implementation.
The samples and verdicts record what happened on the measured machine.
Reference common inputs, subjects, protocols and native series once.
[Git commit and tree objects](https://git-scm.com/docs/git-commit-tree)

## Options and cost

| Option                                                               | Guarantee                                                                                                                                   | When to use it                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A · Record the observation and reconstruct the model when needed** | The original report can be regenerated. A later untimed Java load can supply a model for an independently identified structural comparison. | Default for the selected corpus, including all 84 Java-only fallbacks. An ordinary row adds zero model-export bytes and zero export checksums to the durable evidence.                                                                                                   |
| B · Preserve a verified structural witness                           | A consumer can inspect a particular feature of the original load even if a replay may lose it.                                              | A named claim needs evidence beyond the normal observation fields. Prefer its smallest sufficient witness, for example the differing annotated axioms. A whole-model claim requires proof that the retained representation preserves the live model in the stated scope. |
| C · Preserve an exact serialization                                  | A consumer can recover or verify a specified byte stream.                                                                                   | A named byte-output test or other active consumer explicitly requires that stream. Its owning contract defines the pin and retention.                                                                                                                                    |

Of the 542 exports, 248 JS root models and 210 JS per-document models served as intermediate inputs to the native comparison.
Its recorded verdict and differences supply the report.
The 84 Java fallback files exist because JS supplied no model.
Their 43 distinct payloads would take **35.08 MiB** compressed before Git deltas.
Holding every distinct model export would take **144.14 MiB** on the same basis.
Both figures describe avoidable storage for this report.
[Storage estimate](2026-11-29-portable-java-js-comparison-report.md#how-much-space-to-budget)

## W3C Time and later pairing

Both W3C Time workers recorded a successful Java load and a blocked Java/JS structural verdict because the JS model was unavailable.
The two saved Java serializations differed only in three local anonymous identifiers and the order of three complete `xsd:pattern` annotation axioms.
A consistent renaming recovered the same structure.
Neither the identifier assignments nor a patch to recreate them contributes a report fact.
The existing comparator checks consistent one-to-one renaming across axioms and annotations, preserving shared references.
[Native comparator](../../util/owlapi-reference/OntologyStructuralComparison.java) · [OWL 2 anonymous individuals](https://www.w3.org/TR/owl2-syntax/#Anonymous_Individuals)

When JS can load that input, use the pinned root and imports, logical IRIs and mappings, released Java dependencies, parser settings, operation and comparison scope.
Date the new verdict to that comparison and record its executions.
Keep the original Java samples attributed to their measured series.
Performance reuse also requires compatible host, budgets, protocol and equivalent work.
A new full campaign produces its own native series.
A missing JS result has no ratio.
A measured refusal retains its diagnostic cost.
[Shared measurement harness](../../util/owlapi-reference/README.md)

## Acceptance and review

- Regenerate all four report sections and open their evidence links with model exports, their file pins and the original attempt directories unavailable.
  Cross-check every reported outcome and sample against the verified acquisition records during migration.
- Exercise a Java-only observation, then add a later JS result.
  Keep the original samples attributed to their series.
  A reader of the first Git revision can see why structure was blocked.
  The later revision attributes its axiom verdict to the new untimed comparison.
  Release qualification produces its own evidence under its existing contract.
- A consistent anonymous-individual renaming passes.
  A split shared individual, added axiom or changed annotation grouping fails structural comparison.
  A changed input or import invalidates the affected pairing.
- During cutover, check for independent consumers before disposing of scratch.
  Preserve unique source code, observed differences and any material still required by such a consumer under its owning contract.
  A raw attempt's reference to its own intermediate file creates no archival requirement for the report.

The comparator maintainer owns acquisition checks.
The report maintainer owns the committed observations and the ability to regenerate the HTML.
The repository owner reviews the report design before implementation.
