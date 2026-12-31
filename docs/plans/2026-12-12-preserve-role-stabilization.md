# Stabilize RDF property roles in preserve mode

**Superseded · reviewed 26 December 2026.**
Slice 122 changed role resolution.
Review found three semantic problems and a work regression.
The follow-up starts at slice 123 and carries the original checks forward.
See the [follow-up plan](2026-12-13-preserve-role-and-wine-performance.md).
[preserveRoleReplay.test.js](../../model/preserveRoleReplay.test.js) · `05c66702` · [Implementation inventory](implementation-inventory.md)

**Implementation plan · 12 December 2026 · OwlAPI 0.2.0**

The original task was one bounded correction to the public preserve-mode loader.
Resolve three reproduced regressions, keep the four original repairs and establish a small independent check of the underlying rules.
The decision at the end of this slice is whether the implementation is ready for final local qualification or needs a narrower design.

## Scope and evidence

This is an R3 follow-up to SLICE-116 for the risk of silently changing an ontology.
The mapping maintainer owns the decision rules and integration.
The release maintainer owns qualification.
Carry forward REQ-115/116, AC-116, DEC-103/104 and QA-101 through QA-104 from the [runtime remediation plan](2026-12-11-post-0.1.0-runtime-and-release-remediation.md).
The [source-preserving contract](../compatibility/canonical-vowl-prerequisites.md#source-preserving-loading) and [property-role guidance](../compatibility/rdf-parser-metadata.md#resolving-competing-property-roles-in-preserve-mode) govern outcomes.

| Revision                                   | Purpose                                                      |
| ------------------------------------------ | ------------------------------------------------------------ |
| `d80e1bb327e6f3e58f87e658a72c8210104f9c94` | Cumulative comparison before the four original fixes         |
| `f4921c43423c0a0221488b3d02db04ffb61add66` | Immediate parent for attributing the three regressions       |
| `552bb5502e7a1f2eca45a4840e179a6fc3c3844d` | Paused implementation and starting point for this correction |

Retain the 21 local commits.
At the pause, 20,383 Jest tests passed with 26 skips and a worker teardown warning.
The 14 comparison drivers covered 60,230 matched loads per revision across 106 families.
Statement order affected 28 families on the cumulative baseline and one on the paused version.
These observations precede the three new review cases.
The same conflicted `pendingTie` inputs gave identical per-order results on both revisions, varying between a datatype definition and class equivalence.
Track that choice separately as a compatibility question.
A change to its behavior requires an explicit policy decision.

The local evidence directory is `owlapi-preserve-20261212` under the maintainer's Codex `owlapi-evidence` folder.
Use `PAUSE-552bb550.md`, `review-register.json`, `verified-552bb550.json` and `pause-commands-552bb550.json` to locate the saved inputs, outcomes and qualification commands.
Keep the historical records immutable.
Record the actual starting SHA and any material drift before implementation.
Use the known revisions above even when a plan-only commit becomes the immediate parent.

## Decision contract

RDF represents a graph as a set of triples.
The OWL reverse mapping governs graphs meeting its preconditions.
For conflicting source assertions beyond that mapping, use the project's preserve-mode rules.
Keep the named assertions available to profile assessment, including any reserved-vocabulary violations.
A successful load can still have an invalid source assessment.
See [RDF graph semantics](https://www.w3.org/TR/rdf11-concepts/#section-rdf-graph) and [OWL 2 reverse mapping](https://www.w3.org/TR/owl2-mapping-to-rdf/#Mapping_from_RDF_Graphs_to_the_Structural_Specification).

Apply these decisions to the affected component, with declarations, imports and configuration fixed.

| Decision                          | Required behavior                                                                                                                                                                                                                                                                                                |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DEC-122 · Independent evidence    | Respect explicit declarations, accepted built-ins and independently supplied roles. A self-supporting cycle cannot justify its own premise. A domain supplies class evidence under either property reading. A disputed range cannot break its own tie.                                                           |
| DEC-123 · Competing claims        | Evaluate equal-strength claims from the same surviving evidence. Resolve specific uses and independently grounded links before allowing weaker groups to decide a disputed role. An established property can type a filler even when that filler cannot vote in reverse. Preserve each member's explicit roles.  |
| DEC-124 · Withdrawal and locality | Track support by supplier, direction and conclusion. Reconsider a challenged set together. Withdraw only unsupported conclusions and retain independent alternatives. A disconnected group, a redundant witness or a label cannot determine the role of an unrelated property.                                   |
| DEC-125 · Terminal outcome        | Preserve the specified axioms when the role is determined. A genuinely unresolved multi-role use raises `OWL_SYNTAX_ERROR` with `RDF_AMBIGUOUS_PROPERTY_ROLE`. Retain `RDF_INCOMPATIBLE_PROPERTY_ROLES` for the existing incompatible controls. Preserve the manager's publication boundary and retry semantics. |

These rules preserve the existing profile, strict and compatible behavior, import boundaries, diagnostic vocabulary and public API.
No data migration, new runtime dependency, policy switch or persistent cache is needed.
Keep the frozen profile authority and historical evidence intact.

## SLICE-122 · Resolve the three public regressions together

**Traceability.**
REQ-122 and AC-122 below apply DEC-122 through DEC-125 to the existing SLICE-116 acceptance and resource controls.
Work from the paused code in the current checkout.
The design, tests and runtime change form one slice with a single implementation review decision.

### REQ-122 · Establish the expected observations first

Use the prefixes, `declarations`, loader and fixtures in [the public replay suite](../../model/preserveRoleReplay.test.js).
For each pair below, run the control and the variation through a fresh `OWLManager` using `loadOntologyFromOntologyDocument`, Turtle and `parsingMode: "preserve"`.
Use both a `StringDocumentSource` and a `StreamDocumentSource` yielding seven-byte chunks.
Compare identical inputs across all three revisions.
A separate read-only replay during planning reproduced all three failures on the paused revision and both earlier revisions agreed on each expected result.
Capture the failing and corrected observations in the implementation evidence.

1. **Boolean evidence across linked properties.**
   Use the disconnected-chain fixture at width four with `:p0` declared a datatype property.
   Make `:q3` the functional property in place of the fixture's terminal functional declaration.
   Use `:h a owl:ObjectProperty .` and `:X rdfs:subClassOf [ owl:onProperty :h; owl:someValuesFrom [ owl:unionOf (:f3 :d) ] ] .`.
   Compare the chain alone with the chain preceded by `:g owl:onProperty :k; owl:someValuesFrom :a,:b .` after the declarations.
   The paused version switches `:q3` to data.
   Both variants must classify `:q3` as a functional object property, retain the object subproperty axiom from `:p3` to `:q3` and keep the other three subproperty axioms in the data category.
   Preserve the extra assertions in the augmented graph.
2. **A declared group after withdrawal.**
   Use the case named “a dormant use cannot repeatedly withdraw an independently supported output”.
   Append `:q a owl:DatatypeProperty .` to the variation.
   The paused version raises `RDF_INCOMPATIBLE_PROPERTY_ROLES` on that variation.
   Both variants must terminate successfully and retain the data-property domain of `:p` on `:a`.
   Keep the added declaration.
   Check the existing mutually dependent sibling refusal alongside this success.
3. **Built-in datatype evidence.**
   Use `competing` with `:k a owl:FunctionalProperty .` and `xsd:string owl:equivalentClass :j .`.
   The paused version raises `RDF_AMBIGUOUS_PROPERTY_ROLE` until `:e rdfs:label "test" .` is added.
   Both variants must reconstruct `:k` as a functional object property.
   Keep the label when present.
   This fixture establishes compatibility for this combination of assertions, without establishing a general object-first preference.

### Independent reference and transformations

Before changing production behavior, express the decisions as a small test-only reference evaluator for the finite role graphs above and the four original cases.
Prefer a local helper in the replay suite or a dedicated `model/preserveRoleReference.test.js` if separation improves readability.
Use hand-specified facts, dependencies and expected decisions.
Derive the fixtures and expected roles without using translator results, cached proof states or the production ranking and scheduling functions.

For these small inputs recompute supported claims from the explicit seeds after each proposed withdrawal.
Use plain sets of facts and full recomputation in the test evaluator so it can expose a missed dependency in the incremental implementation.
Follow eligible rules to closure, considering competing claims together.
A conclusion must have a derivation from surviving evidence that excludes the challenged conclusion as its own premise.
Check the evaluator itself against hand-derived positive, conflicting and unsupported-cycle examples, including removing one of two suppliers and then the last.
Keep its scope limited to the specified role fragment.
Where the contract gives no unique result, record the uncertainty instead of guessing a precedence.
Use the pinned Java 5.5.1 comparator for supported OWL constructs under the existing oracle policy.

Exercise original order, reversed statements, relevant sibling swaps, redundant support, unrelated additions and both input forms.
Preserve list order and blank-node relationships when transforming a graph.
For identical graphs compare complete structural axiom sets or the exact typed refusal.
For augmented graphs compare the unaffected roles and assertions, then check the intentional additions separately.
Check source assessment independently, including `RESERVED_ENTITY_IRI` on the named-assertion fixtures.
Use fixed finite examples that fail if unrelated evidence decides a role.
This is [metamorphic testing](https://eprints.whiterose.ac.uk/id/eprint/110335/).

### Implementation boundary

Trace public loading through [manager discovery and publication](../../model/owlOntologyManager.js), [RDF translation](../../internal/mapping/rdfToOwlTranslator.js) and [proof ownership](../../internal/mapping/roleProofIndex.js).
The translator owns role policy.
The proof index owns independent support, replacement and retraction.
Keep the independent evaluator outside the shipped package.
The following seams are predictions.

- In `#replayRegion`, account for competing uses reachable across the property component when tracking Boolean operands.
  Keep component membership distinct from an individual property's declared roles.
  Reuse [the existing list traversal](../../internal/mapping/preserveRoleList.js) and its ownership and length checks.
- Reconcile `#withdrawCircularUses`, `#propagateGroups` and `resolveRoleWaves` with the proof index's exclusion and batch operations.
  A declared supplier can remain grounded while a particular output lacks support.
  Distinguish that withdrawn output from an independent supplier of the same role.
  Apply only conclusions justified by the common surviving evidence, then wake affected consumers.
- Align equivalence-source detection in `#settleSingletons` with the built-in datatype rule used by `#premisesFor` and link evaluation.
  Reuse the existing datatype predicate within its current scope.
  An incidental literal must not be needed to seed that fact.

Keep the indexed worklist and document-scoped proof identities.
Invalidate derived decisions when their support, import view or pass changes.
Prove termination with the existing grounded fixed-point machinery or a demonstrated equivalent.
Reject fixes based on traversal order, arbitrary iteration limits, fixture names, global precedence or repeated whole-graph scans.
Preserve caller budgets, cancellation, import isolation and the first terminal failure.
Serialize edits to the shared resolver and generated facts.

### AC-122 · Acceptance and regression controls

The three pairs must pass against the independent expectations.
Retain these original public outcomes and their existing contrary controls.

| Original case       | Acceptance                                                                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contested range     | Functional object property, object range and class equivalence survive reordering.                                                                             |
| Two blocked fillers | Ambiguity is explicit. The failed named load registers nothing. A declaration resolves the role and retry on the same manager succeeds.                        |
| Opposing groups     | The class-domain case retains class equivalence and 14 named assertions. Independent data evidence selects the datatype definition in its counterpart.         |
| Linked subproperty  | The data domain and data subproperty survive. Consistent explicit object evidence selects object axioms. Incompatible declarations retain the typed rejection. |

Use the maintained focused entry point on Node.js 26.15.0 with npm 12.2.3 and include any new test file in the selection.

```powershell
npm test -- --runInBand --runTestsByPath model/preserveRoleReplay.test.js model/sourcePropertyRoles.test.js internal/mapping/roleProofIndex.test.js internal/mapping/rdfToOwlTranslator.resource.test.js
```

Repeat the existing work-count controls for Boolean chains, shared fillers, overlapping supports and withdrawal.
Compare increasing sizes including the 32- and 64-link Boolean case, checking retained axioms as well as visits, proof inputs and lookups.
Vary properties and fillers independently.
Guard against pair expansion without a supported output and a full rescan per link.
Retain the active deadline, cancellation and cyclic import tests.
Use the [benchmark policy](../performance/resource-budgets.json) for the affected real-document comparisons in both profiles.
Measure one warm-up and five runs in alternating fresh workers against the implementation parent.
A confirmed increase above 20% in median wall time or peak heap blocks acceptance and requires a design reassessment.
On 25 December the owner decided that this limit advises, as described in the [measurement plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide).

## Review and completion decision

1. **Local checkpoint.**
   Follow the existing HISEW and repository commit rules.
   Checkpoint the plan separately if required by the active workflow.
   Before signing the implementation, run affected suites, scoped formatting and lint, architecture, exports and package checks.
   Refresh covered provenance via the existing generators, inspect the delta and verify it.
   Use the installed committing-to-git skill's `commit create` workflow, detailed per-file rationale and signature verification.
2. **Independent verdict.**
   Run the established native GPT-6.3 Astra Max ordinary review at the repository root on each exact new full SHA.
   Record the diff read and explicit verdict.
   Compare the cumulative result with `d80e1bb3` and the correction with `552bb550`.
   Replay the 14 saved drivers on matched inputs and orders, the 9,728 explicit choices and the three new pairs.
   Report differences by family, axiom and diagnostic.
   Investigate lost successful loads, changed classifications and changes to prior ambiguity decisions even if outputs are stable.
3. **Stop rule.**
   Triage each finding against the original four cases, the three new regressions, the documented contract, reproducible public regressions against the cumulative baseline and measured resource behavior.
   Record a small reproducer and evidence for each disposition.
   Leave genuinely unspecified policy questions with the maintainer.
   If a qualifying defect survives this correction or the same failure recurs in another shape, pause after triage and present the smallest failing case, affected rule and narrower design options before another production change.
   Keep the signed checkpoint for comparison.
   A failed candidate stays out of release.
4. **Final candidate.**
   Once the review and acceptance criteria are satisfied, complete the [integration checks](2026-12-11-post-0.1.0-runtime-and-release-remediation.md#integration-checks-and-denominators) against the exact signed candidate.
   Run the seven standing suites, full Jest, pinned Java skip reconciliation, package and installed consumer checks, packed replay, browser and downstream checks and 19 preflight checks.
   Investigate the prior forced worker exit if it recurs.
   Reuse applicable evidence and bind new results to the tested SHA and package digest.
   Keep prior revision results distinct.
   If qualification exposes a material failure, report it under the same stop rule.
5. **Handoff.**
   Report the seven case dispositions, remaining policy questions, verification counts, warning and skip dispositions, work measurements, exact verdict and any unverified release prerequisites.
   End this task when the local checks pass and no qualifying blocker remains.
   Keep delivery local.
   Publishing, rewriting commits or reverting the series requires separate authorization.
   On interruption, resume from the last verified checkpoint and rerun only missing or invalidated checks.
