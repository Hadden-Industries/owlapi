# Implement Java-compatible RDF traversal

**Implemented and locally verified as of 26 December 2026.**
The compatible reader is active and locally qualified.
The later deferred-root regression covers both writers.
Keep formal package qualification, host timing and platform checks open.
[javaRdfTraversal.js](../../internal/mapping/javaRdfTraversal.js) · `5e821fe1` · [Implementation inventory](implementation-inventory.md)

**OwlAPI 0.2.0 · HISEW R3 · Local implementation complete · Release qualification open**

**Make the result of a Java-compatible RDF load depend on the facts available when each Java handler runs.**
Preserve the broader outcomes selected by the owner.
Callers rely on the model, imports, annotations, residuals and failure effects together.
A correct count or one repaired grouping example cannot establish this.

## Current direction and holds

The [revised design](../designs/java-rdf-traversal/design.md) at signed `0ff5ee3775b31d29ced0335990a7ad73c34c5825` controls this plan.
Read its [research and corrections](../designs/java-rdf-traversal/evidence.md) and [verification contract](../designs/java-rdf-traversal/verification.md) with the plan.
They travel together in this repository.
Where the original review or an earlier proposal differs, use the [twelve dispositions](../designs/java-rdf-traversal/evidence.md#external-review-disposition) and the decisions below.

The owner adopted [source-informed design and independent verification](../adr/0019-java-profile-source-inspection.md) on 17 December.
Apply the [research procedure](#source-inspection-and-public-verification) immediately to SLICE-136 and subsequent slices.
Retain the signed evidence and decisions for earlier slices.

[Decisions](#decisions-for-the-compatibility-owner) · [First comparison](#slice-133--establish-a-trustworthy-failing-comparison) · [Checks](#maintained-checks) · [Recovery](#delivery-recovery-and-closure)

**Runtime amendment.**
The owner selected Eclipse Temurin **25.0.5.1+2-LTS** for all new comparison and qualification runs.
This supersedes the design's proposal to qualify on the older JDK.
[`.java-version`](../../.java-version) already contains `25.0.5+1.2`, the setup-java spelling of this build.
The [repository toolchain selector](../../scripts/java-toolchain.mjs) admitted the installed Windows x64 JDK and its compiler together.
Keep the 25.0.4.1+1-LTS qualification, the later characterization and the new qualification as separate editions.
Never rewrite a historical identity or treat the new selection as a completed qualification.

| Question                    | Disposition                                                                                                                                                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What was checked?           | The public switch at `e39deda7`, local package qualification at `5e821fe1` and the separate storage regression at `8097050c`.                                                                                           |
| What is implemented?        | Slices 133–140 delivered the Java-compatible reader. The corrected package passed both installed ESM names and nine default browser comparisons, each covering 248 cases.                                               |
| What remains open?          | The combined cardinality observation was verified under the ordinary test contract. No waiver was used. Keep the separate Mac and Linux measurements for the `normative-v1` defaults open.                              |
| What is the delivery state? | Local verification covered 7,801 passing tests with one release-only skip at `5e821fe1`. The later storage checkpoint recorded 7,805 passes and one skip. Formal producer and hosted qualification remain separate.     |
| What remains independent?   | The [preserve-mode publication hold](2026-12-13-preserve-role-publication.md#review-stopping-and-recovery) survives. A Java repair cannot settle preserve priorities, authorize a second solver or promote the package. |

The Mac and Linux measurements above are M-9 in the [measurement plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#open-measurements-in-one-place).

### Execution discipline to prevent review churn

At the original planning checkpoint, across SLICE-135 (25 checkpoints), SLICE-136 (25 checkpoints; 200,383 cumulative diff lines reviewed, 17.5 times the 11,427-line final diff), and SLICE-137 (6 checkpoints; finding counts `18 -> 12 -> 7 -> 5 -> 4 -> 7`), the cumulative findings were genuine reproducible P1/P2 defects caused by five recurring structural gaps.

1. **Patching individual witnesses instead of closing the whole defect class.**
   Cancellation precedence recurred across 4 SLICE-137 review rounds, constant-output quadratic work recurred across 5 rounds, unclassified factory `RangeError` leaks recurred across 3 rounds, and authored-versus-canonical identity recurred across 2 rounds.
2. **Missing compound-AST structural hash memoization and document-scoped canonical interning.**
   [`internal/collections/structuralHash.js`](../../internal/collections/structuralHash.js) caches digests only for `IRI` nodes via `iriDigests`.
   Its `hashNative()` and [`structuralComparator.js`](../../internal/collections/structuralComparator.js) `equalNative()` recursively walk every frozen `OWLStructuralObject` on every set, map, and equality check, forcing fragile ad-hoc caches in higher layers.
3. **Scattered manual cancellation checks.**
   [`internal/mapping/javaRdfTraversal.js`](../../internal/mapping/javaRdfTraversal.js) contains 46 direct `this.#df.*` call sites, and [`internal/mapping/javaRdfSubjectView.js`](../../internal/mapping/javaRdfSubjectView.js) retains multiple synchronous `subjectIndex()` backdoors alongside cooperative preparation.
4. **Reactive per-handler verification against released OWLAPI 5.5.1.**
   Checking handlers only after a review failure repeatedly surfaced unmodeled released behavior instead of settling the handler family upfront under [ADR 0019](../adr/0019-java-profile-source-inspection.md).
5. **Using cumulative LLM review as a fuzzer instead of shifting discovery left.**
   `fast-check` is already installed in [`package.json`](../../package.json) (`>=4.11.0`) and required by [the verification contract](../designs/java-rdf-traversal/verification.md#generated-differential-tests), yet zero tests under `internal/mapping/` use it, and no local multi-counter work or proxy-factory cancellation harness runs before signing.

**Governing rule for SLICE-137 closure through SLICE-140.**
Fix whole defect classes at architectural choke points rather than patching single witnesses.
Run all four [mandatory shift-left pre-review verification gates](#mandatory-shift-left-pre-review-verification-gates) and the [pre-signing sibling-sweep](#pre-signing-sibling-sweep-checklist) over `git diff <slice-base>` before refreshing provenance or signing a checkpoint.
Target one clean signed checkpoint per remaining step.

### Decisions for the compatibility owner

The owner answered “Yes” to Q1, Q2, Q3 and Q4.
These decisions govern the corresponding proposals in the design.
The decisions settle the acceptance criteria.
On 16 December the owner selected [one typed observation and claim contract](#recovery-after-the-second-slice-135-verdict) over the existing indexes and confirmed DEC-152.

| Decision                | Direction and consequence                                                                                                                                                                                                                                                     | Effect on delivery                                                                                                                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1 · DEC-144 · Accepted | Include Java-compatible syntax sequencing, allocation evidence, compact graph and read-view changes. Permit private manager changes only for demonstrated identity, signature or allocation needs. Keep public interfaces and other modes unchanged.                          | SLICE-134 onward can retain information that a translator-only repair cannot reconstruct.                                                                                                                        |
| Q2 · DEC-145 · Accepted | Require a complete stable Java result for fixed input, configuration, entry route and allocation history. Where selection varies, use a reproducible fresh explicit result only when every represented route produced that whole result. Keep advanced histories as controls. | SLICE-133 measures each route. SLICE-135 through SLICE-140 cannot accept an unclassified variable result. No majority vote, combination of outputs or random JS answer.                                          |
| Q3 · DEC-146 · Accepted | Match the labelled E6 refusal in released OWLAPI 5.5.1. Report `OWLSyntaxError` with `OWL_SYNTAX_ERROR` during reconstruction. This changes a previously successful but incomplete JS load into a refusal.                                                                    | SLICE-137 must preserve causal detail and available source position, discard the failed attempt and prevent parser reselection. Verify both successful neighbors and repeat the checks on the installed package. |
| Q4 · DEC-147 · Accepted | Retain documented JS selection and annotation association for multiple explicit ontology headers. Apply the released Java candidate filter to import-derived identity, including E3, within that contract.                                                                    | SLICE-138 preserves AC-2, diagnostic fields and registrations. Compare the JVM’s different multi-header choices explicitly.                                                                                      |

**Applying Q2.**
Labelled E7 and E8 support the accepted rule for their measured bytes.
Generated E8 varied even under explicit Turtle and RDF/XML.
Bind a cold start, repeat it in new processes and compare automatic routes separately.
Escalate missing history, conflicting stable outputs or a result absent from any represented route.
No assumption about provider equivalence follows from the format key.

**Why Q3 matters.**
The [versioned profile](../compatibility/behavior-profiles.md) covers observable quirks of the pinned Java release.
The [released handler](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/TripleHandlers.java#L2370-L2398) checks the last addition after processing a nonempty payload.
In the measured labelled case there was no last axiom.
Java threw `IllegalStateException` and JS returned just the chain.
That apparent success lost the functional declaration and its label.
Document the changed outcome for affected callers and test the precise failure phase.
Keep the Java quirk confined to this profile's compatible RDF path.
A later upstream change requires a new profile decision.

**Q4 preserves the explicit-header contract.**
The [existing compatible rule](../compatibility/rdf-parser-metadata.md#interpretation-and-imports), [AC-2](2026-10-02-rdf-consumer-compatibility.md#accepted-outcomes-and-slices) and [both-profile tests](../../internal/mapping/multipleOntologyHeaders.test.js) select an embedded base, then the retrieval IRI, then the documented deterministic tie rules.
A planning comparison used the released distribution on the selected JDK and the embedded-base test strings.
With explicit Turtle and TriG the JVM selected `urn:x` without a version.
With the base header it placed both labels on the ontology.
JS requires `https://example.org/terms/`, version `urn:base:v1` and only the base label.
Without the matching base, JS requires the catalog IRI, version and label.
Preserve those distinctions in the comparison.
Do not silently discard the secondary subject or treat a literal import as a request to fetch a document.

### Settled engineering choices

- **DEC-148 · One Java authority.**
  Use the [private interpreter and schedule](../designs/java-rdf-traversal/design.md#one-private-traversal-module).
  Keep typed construction, validation, execution checks, manager resolution and publication with their present owners.
  Do not ship a new public switch, alternate parser, service, JVM, generalized hash library or compatibility shim.
- **DEC-149 · Independent proof.**
  Use the locked release, real JDK collections and small independent models.
  Adopt the proposed development-only fast-check route subject to ordinary dependency and rights checks.
  Its generators supplement fixed public examples.
  They cannot select expected behavior.
  See [tooling](#tooling-and-oracle-ownership).
- **DEC-150 · One activation.**
  Exercise vertical paths in private test assemblies, then switch Java-compatible discovery and reconstruction together.
  No automatic legacy fallback, dual production loads, repeated import requests or intermediate public behavior.
- **DEC-151 · Preserve execution identity.**
  Apply the owner's JDK amendment above.
  Keep `java-owlapi-5.5.1`, `normative-v1`, package version, syntax options and public defaults.
  A new compatibility preference outside an accepted repair needs a separate version and migration assessment.

Use HISEW directly at workflow revision `f825881bc474c397f560999eff4d6cdb3dfe9fc3`.
Apply the planning guidance, workflow progression and engineering principles.
Retain the software selection, architecture, performance and resource governance rules.
Reuse the project's R3 trace and independent assurance.
The mapping maintainer owns integration.
The compatibility owner decides disputed public outcomes.
The manager maintainer owns publication and recovery.
The release maintainer owns qualification and any later rollout.

## Scope and proof contract

The selector is the **resolved** Java 5.5.1 behavior with compatible RDF mapping, including the Java default.
The default profile when no profile is supplied remains normative.
A format hint, parser choice, parsing mode and manager entry point are separate inputs.
Only the selected route gains this traversal.
Check string, stream, prepared and direct inputs.
Carry foreign DatasetCore and data-factory contracts through the existing seams.
Keep Java strict, preserve and every normative mode unchanged.
Leave custom parsers, OWL/XML, Functional Syntax, writers and loader authorization intact.

Keep signed `d9de07e995d2baf95f66bfa52878f385d5366176` as the common pre-Java baseline, plus the gains on `5e7f9e38`, `9337c988` and `04c74ee3`.
Compare each signed candidate with the same input and its actual parent.
The earlier narrow experiment retained the original examples but surrendered later matches.
It is not a fallback.
The active design covers 31 Java comments grouped under [twelve decisions](../designs/java-rdf-traversal/verification.md#matrix-of-outstanding-java-observations).
E, J, R and C below use those fixed labels.
Preserve all variations and [earlier controls](../designs/java-rdf-traversal/verification.md#earlier-controls-that-remain-binding).

### Requirements, acceptance and quality scenarios

Each row names the initiating condition and the observable result.
A slice must demonstrate both the required behavior and an adverse or neighboring control.
The linked matrix supplies exact input spelling and expected outcomes.

| Trace                     | Requirement and acceptance                                                                                                                                  | Quality scenario and observer                                                                                                                           | Delivery                   |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| REQ-128 · AC-128 · QA-128 | Bind an independent public oracle. Refuse a wrong artifact, route or incomplete comparison. Preserve all result fields and differing histories.             | A repeated, identical input changes Java model while counts stay equal. The comparison identifies both complete outcomes and their routes.              | 133, 140 · DEC-145/149/151 |
| REQ-129 · AC-129 · QA-129 | Recover the selected event sequence, allocation order and source identity without changing graph membership, metadata counting or parser limits.            | A stream splits inside a character or contains a last repeated hit after graph merging. The cursor and reference agree after original graph release.    | 134, 139 · DEC-144/148     |
| REQ-130 · AC-130 · QA-130 | Make only the actual pending operations affect traversal. Match independent map, slot, set and snapshot histories and J10 output.                           | A duplicate adds no distinct object yet changes the next owner's order. A consumed class statement cannot have that effect.                             | 135, 137 · DEC-145/148     |
| REQ-131 · AC-131 · QA-131 | Make visit-time evidence govern typed expression and property use. Retain the object-first cases and separate local uses from enduring evidence.            | A class arrives before a range or a minimum follows an existential. Correct type, exact declaration count and caller depth checks survive.              | 135–137 · DEC-148          |
| REQ-132 · AC-132 · QA-132 | Reproduce reification, list ownership, actual retry and replacement effects. Charge each surviving structural variant correctly.                            | Empty, suppressed, unrelated or absent last additions distinguish a residual, successful retry, removal and typed failure.                              | 137, 139 · DEC-145/146     |
| REQ-133 · AC-133 · QA-133 | Keep discovery, import visibility and reconstruction distinct. Select identity and annotations together. Preserve authorized callbacks and failure effects. | An occupied provisional ID, diamond, back edge or failed root cannot expose future roles, publish an unfinished root or destroy completed Java imports. | 134, 138 · DEC-144/145/147 |
| REQ-134 · AC-134 · QA-134 | Preserve limits, cooperative fairness, bounded retained state and isolation across supported inputs.                                                        | At exact limits construction succeeds. One lower refuses at the justified stage. An abort during a no-output scan reaches the caller unchanged.         | 134–140 · DEC-148/150      |
| REQ-135 · AC-135 · QA-135 | A single qualified reader reaches source, packed and browser consumers with no test dependencies or hidden legacy path.                                     | A stale archive, missed path, changed graph, incomplete verdict or different runtime cannot receive qualification credit.                               | 139–140 · DEC-149/150/151  |

## Tooling and oracle ownership

**Release authority.**
Use the [release source binding](../designs/java-rdf-traversal/evidence.md#release-source-binding), [ordered lock](../compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json) and [published provenance](../compatibility/profiles/java-owlapi-5.5.1/provenance.json).
Read the exact release Git objects at `f760b3a4c107c6d5f90f856e5680c39b18af646f`.
The similarly labelled local Maven source archive contains a later header rule.
Exclude it and its sibling binary.
Recheck source-derived claims against the actual distribution.
Do not copy upstream implementation bodies.

| Check      | Required identity or action                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JDK        | Pass the absolute JDK directory to `observeSelectedJavaJdk`. Bind both tools, vendor, full runtime and release-file digest. Use its returned executable. Refuse a mismatched executable, PATH default, old pin or JRE-only setup even if a version prefix agrees.                                                                                                                                                                               |
| Classpath  | Verify all 64 entries in order by path, size and digest. Lock SHA-256 `53caf8d60ad073dc9485df59d67abd250c61a56a35cab7851c9ab1c88ab26374`. Require the distribution first, SHA-256 `747b1a5269fee2992487dcde946f16dfbc14aa458d50854994a0485cf263ce07`. Record actual class origins and `5.5.1.2024-09-07T21:41:32Z`.                                                                                                                             |
| Launcher   | Use [`runJavaObservation`](../../util/owlapi-reference/run-java-observation.mjs) with explicit `java`, classpath, source and a created fresh output directory per invocation. Use absolute input paths. Check status, signal, error, completeness and limits. Bound batches to the launcher timeout and output buffer. A partial batch is inconclusive.                                                                                         |
| Driver     | Adapt the [existing consumer probe](../../util/owlapi-reference/RunRdfConsumerContract.java) pattern in a new development driver. Its plain `5.5.1` guard rejects the timestamped artifact. Do not loosen [frozen evidence validation](../../util/owlapi-reference/validate-released-oracle.mjs) or recaption old runs. Capture the selected parser separately from the returned format.                                                        |
| Comparison | Use the [comparison protocol](../designs/java-rdf-traversal/verification.md#comparison-protocol). Compare complete structural keys or independent typed records with scope-consistent blank bijections. Keep ordered chains, lexical forms, language, datatypes, axiom annotations, ontology annotations, IDs, imports, closure, residuals, warnings, assessment, error phase and manager effects. No simple rendered-string or count equality. |

### Source inspection and public verification

Before changing a family of operations, follow the relevant released Java path as a whole.
Start with the entry route and actual registration, including inherited eligibility checks and effects on a decline.
Identify which operands are visible, which reads consume them, what survives reuse and when errors become observable.
Use these findings to choose discriminating inputs and write the behavior in project terms.
Keep the JavaScript architecture and implementation independent.

Record the question once in [`compatibilityResearch`](../provenance/provenance.json) under `referenceOwlapi551Release`.
Use [ADR 0019](../adr/0019-java-profile-source-inspection.md) for the required provenance and no-copy disposition.
Reuse applicable records and observations.
Keep a source prediction, any supplemental trace, the unmodified public observation and the JS decision distinguishable.
An unresolved prediction cannot supply a passing comparison.
Use the existing comparison and checkpoint review for this evidence.

| Slice   | Source question                                                                                                    | Discriminating public check                                                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 136     | Follow `TripleHandlers`, `Translators` and `OWLRDFConsumer` through matching, typed operands and completed values. | Reverse two `onDatatype` values and compare the selected base and remaining link. Contrast independent data-range acquisitions with reuse of a completed enclosing class. Verify JS depth limits separately. |
| 137     | Follow axiom dispatch, pending annotations, list sharing and scheduled removals through completion.                | Compare E6 with and without a prior axiom, J6 in both emission orders and shared versus distinct list heads.                                                                                                 |
| 138     | Trace the parser factory, import handler and manager through registration, closure visibility and final identity.  | Hold bytes and registrations fixed while varying entry API and import position. Compare IDs, callbacks, retained imports and failures.                                                                       |
| 139–140 | Check the actual dispatch routes and any changed assumptions against the bound release.                            | Verify that production and installed consumers exercise the selected reader. Retain the full public replay, isolation checks and existing activation holds.                                                  |

When a discrepancy appears, revisit the first differing decision and the other callers of that operation.
Keep the existing stop rule, cumulative review base and one review per signed checkpoint.
Source inspection grants no exception to a caller limit, profile decision or unresolved qualification requirement.

### Development reuse

The [selection research](../designs/java-rdf-traversal/evidence.md#reuse-and-adaptation-decision) supports a small handwritten scheduler with a checked registry, existing JS typed operations and a JVM oracle.
Native JS Map and Set are adequate for association and leaf insertion order.
Their iteration cannot provide Java bucket history.
No state-machine framework, second full interpreter in tests or generated Java bodies are needed.

During planning the npm registry reported [fast-check 4.11.0](https://www.npmjs.com/package/fast-check/v/4.11.0), depending on [pure-rand](https://www.npmjs.com/package/pure-rand/v/8.4.2) `^8.0.0`.
The inspected 8.4.2 release has no further runtime dependencies.
Both integrity-checked archives contained MIT licences.
The existing lock's pure-rand 7.0.1 does not meet that range.
No installation was made.
Recheck stable versions, transitive resolution and the supported Node matrix before adoption.
Verify notices, rights and minimum-version conventions.
Use npm to update [development dependencies](../../package.json) and the lock.
No dependency belongs in the runtime package.
If adoption fails, keep fixed controls and the independent oracle moving.
Resolve the specific tooling gap before claiming generated coverage.

Use [fast-check's model-based interface](https://fast-check.dev/docs/guides/model-based-testing/) in Jest.
Use ordinary generated document properties, `fc.asyncProperty` for transports and `fc.asyncModelRun` for operations.
Follow the [generation and reduction contract](../designs/java-rdf-traversal/verification.md#generated-differential-tests).
Compare small membership histories with plain arrays and ordering with actual JDK collections.
Use the actual released manager for semantic answers.
Only external access, controllable time, cancellation and injected failures need controlled substitutes.
Never mock the traversal under test.

## Change ownership and dependencies

The paths below are predictions grounded in the inspected checkout.
Keep private naming and decomposition open.
Reinspect the consumer of each result if a file moves.
Retain the invariant and stop only work that needs a missing authority or unproved mechanism.

| Rule and owner                                                                                   | Consumers and change                                                                                                                                                                                                                                                                | Check against drift                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The [behavior definition](../../internal/behavior/ontologyBehaviorContext.js) selects the route. | [Graph creation](../../internal/parsing/rdf/streamPrimitives.js) and [mapping](../../internal/mapping/rdfToOwlTranslator.js) must resolve the same dedicated policy. Replace reliance on the unrelated literal-type flag.                                                           | Exercise profile × mode × entry combinations. An absent signature callback never means direct translation.                                                             |
| Syntax owns admission. The graph owns distinct row identity.                                     | Adapters sequence Java callbacks. [CompactRdfGraph](../../internal/rdfjs/compactRdfGraph.js), [graph policy](../../internal/rdfjs/graphPolicy.js) and [read view](../../internal/mapping/rdfReadView.js) own occurrence history, origin and projection.                             | A plain event list checks source positions. Independent DatasetCore queries check set identity. Keep both observations even when they differ.                          |
| Java traversal owns one visit's evidence and pending effects.                                    | A private sibling under `internal/mapping/` uses the resolved read view, configuration, declaration inputs, execution controller, factory and transaction.                                                                                                                          | Compare effective registration keys, overrides, guard effects and matcher order to release code and actual outcomes. Keep private order machinery out of public terms. |
| Existing builders own validation and structural equality.                                        | Retain the [factory](../../model/owlDataFactory.js), [axiom semantics](../../internal/model/axiomSemantics.js), transaction and [build buffer](../../internal/model/ontologyBuildBuffer.js). Extract shared operations accepting explicit operands.                                 | Reuse caller limit checks through the last consumer, including foreign factory and cached paths. New code cannot waive a prior rejection by filtering earlier.         |
| Manager owns authorization, import lookup, registrations and effects.                            | [Preparation](../../internal/parsing/rdf/rdfSyntaxParser.js), [manager](../../model/owlOntologyManager.js), [managed index](../../internal/loading/managedOntologyIndex.js) and [publication](../../internal/parsing/rdf/rdfDocumentPreparation.js) exchange actual admitted state. | Compare callback order, identities, visibility, failures and retry from a fresh and reused manager. No parallel publication path.                                      |

**Sequence.**
SLICE-133 establishes trusted comparisons.
SLICE-134 supplies the ordered input.
SLICE-135 proves the first full private result.
SLICE-136 adds the remaining typed decisions.
SLICE-137 couples reification and output admission.
SLICE-138 proves the prepared manager contract.
SLICE-139 changes the production route once.
SLICE-140 qualifies the exact signed package candidate.
The integration owner is the mapping maintainer through activation and the release maintainer thereafter.

After 133, compare JVM collections, adapter callbacks and manager identity independently in parallel.
Coordinate shared graph, translator and manager edits under one owner.
Before activation, use isolated test attempts with fresh state and the real factory.
Use an unpublished transaction for interpreter checks and a dedicated, disposable manager for publication checks.
An unimplemented case is an explicit test gap.
Never route it to the old reader to pass a comparison.
No intermediate checkpoint is independently shippable as the replacement.

### What each checkpoint can prove

The signed runtime already passes the two original groups.
A test that accidentally calls it can therefore appear to validate a candidate that was never reached.
Use different observations at the three stages below.

| Stage   | Actual subject and distinguishing proof                                                                                                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 133     | Unmodified JS and released JVM, each through its real entry. Preserve the observed predecessor divergence. Do not treat either a passing group or an expected failure as evidence that the repair works.                                                                  |
| 134–137 | Exercise the private candidate in a fresh test-owned assembly. Use the same admitted input, factory, execution and validation as production. Prove the selected reader consumed the events and produced the typed result. Keep an independent unmodified JS run.          |
| 138     | Use an isolated copy of the real manager assembly with the candidate bound at the private preparation seam. Preserve built-in parser identity and transfer eligibility. Use independent managers and local fixture resolvers. No second load against live host callbacks. |
| 139–140 | Run the ordinary public entry without test overrides, then the installed package in each supported consumer. Confirm which module and package bytes loaded. Require the candidate's behavior on the discriminating inputs.                                                |

A test-only binding may substitute a private dependency before constructing the manager.
It must not replace the manager transaction or publish another runtime selection option.
Prove the binding by comparing the unmodified reader through the same assembly first.
If the harness makes a built-in transaction look foreign, the observation does not qualify that path.
For a negative control bind the predecessor deliberately.
The class-first and final-hit cases must detect the substitution even when the grouped case still passes.
Remove the binding before crediting production behavior.

## Implementation slices

### Coverage map

Use the [signed cases](../designs/java-rdf-traversal/verification.md#matrix-of-outstanding-java-observations) with these checkpoints.
Each owner keeps the exact input and its nearest control.
SLICE-139 reruns the union through the active reader.

| Checkpoint | Java cases to close                                                                                   | Design review consequences                                                                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 133        | Establish all 31 observations against the released reader, with variable cases classified separately. | P0-1 binds the source. P0-2 separates fresh, advanced and imported allocation histories.                                                  |
| 134        | Preserve the inputs behind E9, J5, R4, C8, J10 and R5 through actual syntax and graph selection.      | P1-6 sequences nested callbacks. P2-1 preserves sparse and dense replay through projection.                                               |
| 135        | E9, J5, R4, C8, J10, R5 and the original grouped controls.                                            | P1-1 distinguishes literal pruning. P1-2 covers slots and keys. P2-2 covers set construction. P2-3 governs aliases and residual identity. |
| 136        | E1, E2, J1, R1, C1, E4, J2, R3, C2, E5 and J4.                                                        | P1-3 covers eager universals, declaration timing, type matching and paired outputs.                                                       |
| 137        | E6, J7, R6, C9, E7, J8, E8, J9, C10, J3 and J6.                                                       | P0-3 covers the missing last axiom. P1-3, P1-5 and P2-2 cover payloads, replacement and head sharing. Repeat P0-2 for anonymous owners.   |
| 138        | E3, E10, E11 and all import, identity and allocation variants.                                        | P1-4 covers manager entry, visibility and deferral. Repeat P0-1 against the actual header filter.                                         |

### SLICE-133 · Establish a trustworthy failing comparison

**Trace** — REQ-128, AC-128, QA-128, DEC-145/149/151.
The comparison maintainer owns this development-only checkpoint.
No production edits.
It can start after authorization to characterize.
Apply DEC-145 per input and retain unresolved route evidence separately.

**First observation.**
Load the [grouped fixture](../designs/java-rdf-traversal/verification.md#original-grouped-discrepancy) on the current reader and the exact released manager.
Vary the extra singleton, body reversal, default or explicit compatible mode and string or seven-byte transport.
Check the sixteen JS outcomes, separately varying actual parser selection.
Require the exact five declarations plus an annotation domain on q.
Only q's functional type remains unparsed.
Check counts of 14 and 16 and the independent warning switch.

Next, insert the class-first range and reverse the grouped property slot as specified in the fixture.
The previous checkpoint produced nine axioms and lost the pending type.
The JVM gives eight, keeping the annotation domain and pending type.
Also run [J10](../designs/java-rdf-traversal/evidence.md#one-duplicate-changes-a-logical-axiom) with and without the last event.
The current reader produces twelve in both cases.
The JVM gains a functional object axiom on the repeat.
A failing assertion must reach the intended public reader with those bytes, phases and typed differences.

**Proof against shallow success.**
**Check the comparison itself.**
Freeze the expected rows from the fixture inventory before the candidate driver runs.
Use the case and variation, byte digest, document and base IRIs, closure, registration state and entry API.
Include requested syntax, configuration, source form, counter history, edition and repetition number.
Record observed parser and returned format separately so a wrong route cannot silently define its own expected key.
For nondeterministic runs record each complete result against the same fixed protocol.

- Compare expected and observed keys in both directions.
  Report missing, duplicate and unexpected rows separately.
- Drop one case and replay its neighbor twice.
  Equal totals must still fail.
  Substitute a different classpath or route and require a binding failure.
- Match document identity and imports before reconciling local models.
  Use one consistent blank mapping per document across all observables.
  A second mapping chosen solely to make the residuals match is a failure.
- Separate a wrong answer from an indeterminate reference.
  A stable mismatch fails.
  A truncated launch, unproven history or conflicting stable routes hold only the affected claim.
  Retain the original bytes and observed failure.

Compare E7's equal-count data and object domains.
Substitute a wrong property, remove one label or move a residual to a different document.
Also test the right refusal at preparation instead of reconstruction.
The comparison must reject each.
It must accept a consistent within-document blank renaming of a returned model.
That concession never applies to renaming the input before running Java.

Use the versioned driver, fixed fixtures and development properties.
Require an unmodified public observation before trusting an instrumented trace.
A trace should identify the first divergent event without changing the model or the failure.
Small batches through the existing launcher are sufficient.
No permanent comparison service.
If a harness changes the parser or misses a result, isolate the observations.
Repair the comparison before relying on it.

**Exit.**
Retain failing-first receipts without making a predecessor bug a passing target for production.
A dedicated comparison job may record known differences outside normal release success.
Confirm it fails on drift and refuses an incomplete run.
Establish all stable reference rows and a route ledger for open cases.
Discovery is complete only for the covered lanes.
Remove temporary predecessor expectations as each path turns green.
Keep its original input and positive expectation in the permanent regression suite.

**Prove the comparison can reach its consumer.**
The historical driver records a returned format class and sorted renderings.
That alone cannot prove parser selection, annotation ownership or manager effects.
First compare one small successful ontology, one residual, one collision and one refusal end to end.
Confirm the result survives collection, decoding and the final comparison.
Keep incompatible observations under separate identities.
If the new driver changes the reference classpath or loads a different parser, resolve that before generating cases.

### SLICE-134 · Preserve what each parser actually admitted

**Trace** — REQ-129/133/134, AC-129/133/134, QA-129/133/134, DEC-144/148.
After 133 the syntax maintainer delivers real string and stream inputs through the private selected read view.
Compare the exact trace after graph release.
Keep the public reader on its prior route.

1. At graph admission assign distinct physical rows in first-admission order.
   Capture resource and literal occurrences, allocation origins, repeats and the first eligible source location.
   Keep declaration, slot and type repeats including adjacent ones.
   Never retain JSON-LD's mutable callback object or claim access to occurrences already removed by expansion.
2. In [Turtle parsing](../../internal/parsing/rdf/turtleStreamParser.js), defer an enclosing first link until the nested item is complete.
   Check `([ :p :o ])`, `(( :a ))`, empty lists and generated labels.
   Capture creation separately from first reference.
   In [RDF/XML](../../internal/parsing/rdfxml/rdfXmlParser.js), process the collection child start and subject.
   Allocate its cell and emit first then list type before linking the parent or preceding rest.
   Keep the reification ID on the parent.
   Empty collections link to nil.
   Validate the [exact route differences](../designs/java-rdf-traversal/design.md#capture-once-at-graph-admission) against callback traces.
3. Keep the physical count and resource checks in the existing [Turtle-family](../../internal/parsing/rdf/n3SyntaxAdapter.js), [RDF/XML](../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js) and [JSON-LD](../../internal/parsing/jsonld/jsonLdSyntaxAdapter.js) adapters.
   Keep real RDF/XML list markers and charges.
   Prove a synthetic Turtle marker has no pending effect before omitting it.
   In J10 compare JS source counts 17/18 with Java's 19/20 independently of the twelve/thirteen-axiom decision.
4. Implement the [bounded occurrence storage](../designs/java-rdf-traversal/design.md#storage-decision).
   For A B A A C require row sequence 0 1 0 0 2.
   Encode sparse repeats as pairs of block-relative unique count and full repeated row ID.
   The example requires two identical pairs (2, 0), even though the duplicate events are adjacent.
   At the storage crossover switch only the active block to dense row IDs.
   Replay must preserve a repeat of a row first seen in an earlier block.
   Test either side of the crossover and the same sequence split at the block edge.
   Compare sparse pairs and dense blocks with an independent array.
   Duplicate-free ingestion and selection use no repeat storage.
   For each sealed block with E events and R repeats target `min(8R, 4E)` payload bytes at 32 bits per word.
   Account separately for overhead, slack and conversion peak.
   Accept a simpler encoding if it meets the measured targets.
   Check offsets, sentinel and count boundaries without allocating billions of rows.
5. For graph selection and merge, project distinct rows in first-admission order.
   Keep the existing provider/matched query order independent.
   Remap the occurrence stream once through checked row IDs.
   An excluded earlier graph cannot supply a selected location or role.
   Retain the existing ambiguity policy for genuinely indeterminate source locations.
   Make long non-identity projections cancellable even when nothing is emitted.
   Preserve existing synchronous callers.
   Release the remap promptly and retain the selected view after original release.
   Do not release borrowed inputs.

**Projection test with exact coordinates.**
Let A, B and C denote distinct triples.
Use these seven accepted events, numbered from one, in two named graphs.

| Source event | 1   | 2   | 3   | 4   | 5   | 6   | 7   |
| ------------ | --- | --- | --- | --- | --- | --- | --- |
| Triple       | B   | A   | C   | A   | B   | A   | B   |
| Graph        | g2  | g1  | g2  | g2  | g2  | g1  | g2  |

Selecting g2 must yield source positions 1, 3, 4, 5 and 7.
First-admission row IDs must replay as `0 1 2 0 0`.
A's selected origin is 4, never 2.
Merging both graphs must yield `0 1 2 1 0 1 0` with three distinct triples.
Both Java reads retain the original count of seven when supplied by the adapter.
Check the merged location policy separately from the evidence that chose the role.
Check ordinary graph enumeration against its original contract independently of these private row IDs.

A selected view cannot refer back to a released term dictionary or mutable provider record.
Abort once while filtering a long excluded prefix and once during dense-block conversion.
Verify the original abort reason, no callback from a discarded attempt and no retained second history.
The current synchronous `project` call cannot by itself yield to a due timer.
If needed, drive a shared remapping operation cooperatively from private Java preparation.
Keep public graph selection semantics and the existing synchronous caller intact.

**Refusal control.**
Carry the existing two-quad RDF/XML fixture through the adapter and the public manager with `maxQuads: 1`.
The second admitted emission must trigger a resource refusal with observed count 2.
Repeat with the first two equal source triples.
A conversion to unique rows before validation would miss that second event.

**Exit.**
Compare adjacent, interleaved, mixed-graph and repeated last hits after selection.
Repeat typed and untyped list observations, terminal malformed syntax and one-over statement and nesting limits.
Confirm failure before dispatch and identical abort reason.
Include maintained comparison providers and foreign DatasetCore with iteration-only history.
Hold the affected syntax if allocation or event order cannot be recovered.
The independent map comparison may continue.

### SLICE-135 · Take the first complete result through ordered pending stores

**Trace** — REQ-129/130/131/134, AC-129/130/131/134, QA-129/130/131/134, DEC-144/145/148/150.
After 134, demonstrate both groups and J10 in an isolated reconstruction.
This is the first vertical path through the new interpreter.
Include the actual declaration and pending-type handlers used here, range consumption and object-property chains.
Include ordered list reads, chain-member effects, domain selection, functional dispatch and residual construction.
Exercise real shared operations rather than a fixed answer for the chosen terms.
Leave annotated declaration timing to 136 and interacting list and reifier owners to 137.
The proof must include actual candidate output through typed constructors and metadata alongside a collection trace.

Use the [eight-phase schedule](../designs/java-rdf-traversal/design.md#schedule).
Each event can update evidence even on a streaming decline.
Insert unconsumed events exactly once.
Finish supported SWRL, then process ranges, general resources and literals, and interleaved axiom-type owners.
Follow with ordinary resources, ordinary literals, inverses and completion.
Nested effects take place before the next visit.
An unresolved statement can survive an eligible pass.
Do not add a convergence loop.

**Make mutation observable.**
Apply released aliases to predicates and resource objects only.
Keep the original subject, literal datatype, spelling and source origin for their own consumers.
Compare exact consumption, first resource removal and first literal removal separately.
First literal removal can leave an empty subject in the map.
A subsequent exact miss cannot prune it.
Each of the five resource slots tests presence by subject regardless of the requested object.
After writing A then B, a destructive probe for the superseded value clears the current slot.
Keep literal roots, resource roots and list cells separate.
Snapshot subject entries on entry, predicates on reaching each subject and values on reaching each predicate.
Retain references to copied children across removal and reinsertion.

**Discriminating mutation history.**
Start a subject pass containing S and T.
While visiting S, remove T's last predicate and insert a different predicate for T.
The existing subject snapshot retains the old, now empty child.
Refetching T by key would incorrectly visit the replacement in this pass.
At a second predicate, remove a later object after its value snapshot has been taken.
The copied value must still reach the attempted dispatch.
Observe consumption separately because the ordinary handler may find the statement absent.
Compare these visit sequences with the release as well as the final store.
Identical final membership cannot prove either sequence.

**Prove order from operations.**
Use real released IRIs and JDK maps and sets as the reference.
Cover subject and predicate levels, empty literal subjects and value reinsertion.
Check zero-capacity SWRL and ontology sets and copied header candidates.
Test 11–14 and 24–26 entries with a last hit and a last miss.
Cover low-bit and full-hash collisions, early growth, tree transition, split, removal and reinsertion.
Apply the [ordering rules](../designs/java-rdf-traversal/design.md#java-collection-order) and constructor-specific IRI splitting.
A one-string blank key remains whole.
Check two-part construction, Unicode and Java leading whitespace.
A final-size sort cannot distinguish J10.
A repeat can change capacity without increasing set cardinality.

**Private identity.**
Test native Turtle `_:x` as `_:genid-nodeid-_:x` and RDF/XML nodeID x as `_:genid-nodeid-x`.
Exercise literal `genid` removal, shared labels and Rio's actual supplied IDs.
Keep document-scoped identity separate from order keys.
For a fresh native load with no earlier allocation the proposed first generated suffix is 2147483648.
Keep import offsets provisional until 138 proves them.
Do not introduce a process-global JS counter.
Where JVM object identity or a generated prefix affects the order, apply Q2 to that lane.

**Exit.**
Require the private result and residual to agree with the released public outcomes on every covered input.
For J10 and R5 use each range target C and i with eleven ranges over f0 through f10.
Run the no-repeat case, a repeat of f2, an adjacent repeat of f10 and a repeat of q's functional type.
Without a repeat require twelve axioms and the pending functional type.
All three final hits require thirteen axioms including functional object q and no residual.
Assert both source forms in every case.
These checks distinguish a lookup that changes encounter order from a new graph member.
Public JS acceptance follows in 139.
Add identity, characteristic, class assertion and named subclass padding without changing pending membership.
Reverse colliding subjects independently of an earlier consumed declaration.
A false first position, wrong empty-child lifetime or unverified ordering operation blocks the affected lane.
Record the first map transition and retain the passing neighbor.

#### Recovery after the second SLICE-135 verdict

**DEC-152 · Java consumption and recovery diagnostics.**
The owner confirmed on 16 December that Java-profile consumption must match the released Java reader.
For `:p a rdf:Property; rdfs:range xsd:string .`, return the data range and consume the type marker.
Keep the optional `RDF_UNTYPED_PROPERTY` explanation of the recovered category.
The consumed statement contributes neither a residual nor an `RDF_UNCONSUMED_OWL_TRIPLE` warning.
Apply the same distinction to bare and already typed controls.
Keep the agreed scoped rule contract, explicit header decision and other profiles intact.

**Change the unit of dispatch.**
The cumulative review at `0938906c` found thirteen failures after the first correction.
The causal comparison used that signed candidate, its parent `2187f14d`, the slice base `38eef168`, the common base `d9de07e9` and the released reader.
Use the following contract for the remainder of this slice and its consumers.

1. Intern a typed statement identity at admission to interpretation.
   Preserve the first authored row for diagnostic terms and locations.
   Normalize predicates and resource objects exactly once.
   Only a named resource can match a vocabulary IRI.
   Use the namespace from the actual IRI split for reserved vocabulary tests.
   A blank label spelling an OWL IRI remains anonymous.
2. Record eligibility observations before the decision to act.
   In the range sweep every pending resource visits the range handler.
   Apply ordered class and datatype inference even when the predicate test then declines.
   In `:q :f xsd:string; rdfs:range :A .` the first predicate visits bucket 0 before range in bucket 2.
   Java returns a data range.
   Replace only `:f` with `:p` in bucket 10 and Java returns an object range.
   Streaming alone and observing only accepted ranges both fail this pair.
3. Keep structural evidence, actual ownership and pending membership distinct.
   A literal `rdf:rest` can invalidate a list and still be eligible for ordinary literal dispatch.
   A resource chain member uses the same typed inverse reader and relative depth as any other use.
   The normalized draft DataRange marker completes in streaming without a second synonym lookup.
4. Give scoped rules the same normalized keys and consumed entries as ordinary readers.
   Deduplicate equal alias spellings in rule adjacency.
   Admit the actual rule payload using the scoped annotation contract.
   Preserve independent property memberships elsewhere.
   Only a real claim excludes a later assertion.
   Keep the eligibility of a named variable binding separate from rule-free class assertions about anonymous individuals.
5. Use one authored-evidence collector for direct and prepared diagnostics.
   Include both qualifier directions, declaration provenance and eligible resource annotation subjects.
   Retain the first applicable warning independently of annotation publication.
   Do not seed visit-time memberships from a future declaration or a diagnostic choice.

Keep the existing indexes and a bounded projection for queried subjects.
A separate full normalized graph would require another retained graph and synchronized ownership and has no demonstrated need.
Require the thirteen reduced controls, their passing neighbors, the original fixed inputs, transport and entry agreement, work bounds and the same cumulative review base before advancing.

**Follow-up at `9cd6d2ce`.**
The first application still conflated a streamed marker with a claimed rule operand.
It also rebuilt a subject projection for each requested predicate.
With N rule lists ending at the same named terminator and N unrelated outgoing statements there, the private DatasetCore path made 4N² + 3N lookups.
Keep the observation and claim design and change the lifetime of those operations.

- Use the same typed property operation in every logical position.
  Keep the original depth cost on cache hits.
  A characteristic deferred at streaming must run its registered operation at ordinary dispatch.
  On the Java path an inverse expression consumes its first resource when translated.
  Two distinct resources can yield an inverse chain plus an inverse-properties axiom.
  Reversing them reverses their uses.
  Literal operands stay available to the literal reader.
  The released manager confirmed the complete results across both routes, transports, annotation policies and batch orders.
  Preserve the other profiles' existing shape constraints.
- A rule marker can finish streaming without occupying a pending bucket.
  Track which atom types and variable bindings the rule reader actually claimed.
  Retain ordinary class assertions required for JavaScript round trips.
  Resolve an authored annotation category before using an inferred logical role for a rule payload.
  Keep the documented scoped refusal for unsupported annotation values.
  An unclaimed resource assertion belongs to ordinary dispatch.
- Reuse a subject's normalized lookup results, including empty results, throughout the structural pass.
  Release that state with the attempt.
  Check doubling at 32, 64 and 128 rules with a shared terminator.
  Observe both map operations and actual row reads.
- Separate category declarations, implicit subject eligibility, the role used by a constructor and residual warning significance.
  Feed normalized evidence and first authored locations into the appropriate warning policies.
  Check annotation suppression separately from consumption and verify that the two reader entries agree.

**Follow-up at `41f951fc`.**
Keep registration, depth and diagnostic evidence independent of earlier visits.
A registered axiom type remains in its owner family when a range test also classifies it as a class.
Check the full cost of every reused structural predicate at its current depth.
Share inverse access between rule predicates and later chains.
Apply the current typed use to a punned property without deleting either logical role.
Preserve the complete supported class and data expression grammar.
For diagnostics, distinguish a direct sibling datatype witness from a transient range observation.
Settle property-level recoveries before anonymous fallbacks.

**DEC-153 · Scoped blank-node evidence.**
The owner accepted an independently verified mapping with unmodified public controls for one named-rule Turtle witness.
The [development fixture and verifier](../../util/owlapi-reference/java-traversal-named-rule.mjs) bind the exact UTF-8 bytes with SHA-256 `c629b03183ec0053e661f6eabc8e8a0544f7af5a1274184077cce330271b1eb0`.
The ordinary manager exposes remapped individuals and source labels but does not publish their association.
Keep the normal comparison selector unchanged.
For this document require the original public controls and a corroborated, bijective association from each actual native and Rio consumer.
The complete model, residuals and profile findings must agree under one mapping.
An independent renaming of residual blanks, an altered link, a different document or a missing control invalidates the proof.

With annotations enabled the two named Turtle owners produce one empty rule, six annotation assertions and two unparsed complement links.
The rule and two links remain with annotation axioms disabled.
Changing only the owner spelling to labelled blanks produces two populated rules.
The named RDF/XML control also retains both bodies.
Keep the original depth-one refusal as a separate JavaScript caller-limit check.
These observations do not choose a result for a different input or settle a conflict between providers.

**DEC-154 · Match the Java route that actually ran.**
The owner confirmed that the Java profile follows released OWLAPI 5.5.1.
When the provider is known, compare each route with its own verified result.
Keep conflicting results out of the shared-result count and retain DEC-145 for unresolved identities or instability within the same route.
Direct Turtle and explicitly formatted manager reads use the native result.
Automatic Turtle manager reads use the Rio result.

Twelve fresh launches established the split for the type-first named rule in the [route controls](../../internal/mapping/javaRdfRuleRoutes.test.js).
The native reader emits an empty rule and a separate label assertion when annotation axioms are enabled.
Rio redirects subsequent literals to the remapped owner, so the label remains on the rule even with annotation axioms disabled.
A label before the type and resource-valued links stay with the original subject on both routes.
Check both transports, both annotation settings, populated blank-owner neighbours and complete loader metadata.
Keep owner identity document-local and interleave native parser and consumer allocations by event position.

**Document-wide validation after `46a9f95b`.**
Keep authored evidence and validation ownership at document scope.
Separate caches only where reading an expression consumes a pending operand or validates it without a claim.
Both readers must see the reifiers, the original OWL 1 datatype marker and the physical first and rest counts.
Two references to a complete rule list are valid, including across readers.
Distinct heads sharing a tail are invalid.
Choose between simultaneous object and data memberships at the typed use.
Validate redirected literal payloads through the same structural checks as other rule annotations.
Consume each accepted annotation with first-literal removal, retaining an empty subject for later visits.
Check the entire model, residuals and profile findings together under DEC-153.

**Constructor eligibility after `d46d5d5b`.**
Keep observation, choice and construction separate.
Complement predicates establish both endpoint roles even when they leave the statement pending.
Use the post-stream Java memberships to choose a quantified rule predicate from its filler.
A named class use, literal value or qualified operand supplies its own typed position.
Do not require a second declaration or consult a future range sweep.
Only named resources identify list type markers.
Count accepted structural uses for residual warnings separately from provisional membership.
Blank labels never name declarations in diagnostic lookups.

**Ownership boundaries after `3cc931f9`.**
Enter the scoped quantifier matcher before all legacy shortcuts, including the `rdf:type` property case.
Use destructive first-literal reads for consumed value, self and cardinality operands as well as rule labels.
Preserve the pending store during validation-only reads.
Use the deprecated `owl:declaredAs` resource handler at the streaming visit.
Only `owl:Class`, `owl:ObjectProperty`, `owl:DatatypeProperty` and `owl:Datatype` emit declarations.
This handler never adds ordinary type memberships and never handles literals.
Record actual class assertions and consumed operands for residual warnings.
A claimed variable or reuse of a data role inferred by the same existential supplies no independent evidence.
Keep consuming data-use evidence through the inverse pass without changing dispatch.

**Pending inputs and implicit effects after `e4eddff9`.**
Read the current five resource slots and the first applicable literal before validating a scoped operand.
Share the selected input between validation and consumption.
Keep physical list multiplicity and untouched later values independent.
Interleave the first streaming translation of each anonymous individual with native parser allocations.
Only private order keys use that history.
Complete named disjointness in streaming and insert the historical self marker's boolean into the literal store without counting another source statement.
Use eligible property categories for shared range evidence.
Keep the narrow diagnostic datatype seeds and carry the same independence decision through both warning paths.

**Rule receiver and payload after `45bf9e48`.**
Build the annotation from the literal returned by the owning pending read.
Include a generated self value even when there is no corresponding graph row.
Observe intersection membership in the Java handler's order, testing both class positions before datatype positions.
Native RDF/XML redirects both resource and literal callbacks after a named rule type.
Retain preceding source statements on their original subject.
The native deprecation handlers use the exact callback IRI without invoking the individual provider.
Preserve the distinction between an asserted marker, a consumed typed operand and a validation-only use in the warning policies.
Automatic Turtle deprecation can expose an unstable generated IRI and a changing functional result within one route.
Keep that history separate under DEC-145 until resolved.

**Receiver completeness after `e0655490`.**
Validate side cardinality across literal and resource roots on each side of the XML receiver change.
Use current slot values for rule annotation eligibility while leaving them outside ordinary map order.
Keep generated statements on the already selected receiver.
Allocate semantic owner IDs independently of Java order labels and exclude every admitted source ID.
Retain the original native callback IRI for the legacy declaration and deprecation constructors.
Count foreign list links by both authored predicate and object.
Apply the three initial diagnostic datatype memberships to all recovery checks.

**Streaming effects and list annotations after `3f8c3633`.**
Complete resource-valued version callbacks before ordinary pending insertion.
Observe class membership on keys and disjoint unions and endpoint inference on disjoint properties, retaining the deferred links.
Keep the list index available to the rule annotation reader without moving a link into an ordinary root.
The JavaScript scoped writer contract requires both annotated rules to survive even when the Java reader loses a direct `rdf:first` literal.
Verify both RDF writers and the axiom limit on reload.
Keep first marker provenance independent of later valid property evidence.

**Constructor order and original terms after `d9019c22`.**
A consuming object intersection or union registers the class role of each resource member before translating it.
Keep validation-only reads and data-range lists independent.
Validate a selected cardinality against its own literal spelling even when an unrelated event has an equal converted value.
Translate the chain superproperty before reading the first cell or consuming the chain.
In native annotation-domain fallback, use the actual parser callback IRIs for both property and target.

The open DEC-145 decision also affects blank callback IRIs in automatic Turtle annotation domains and legacy declarations.
The same authored label acquires a different public IRI on repeated automatic loads.
These are real IRI operands, so a blank-node bijection cannot settle the difference.
Keep those observations out of qualification until the owner selects a policy.

**Ownership and admission after `3c06e58e`.**
Process a Java rule head before its body and keep the two output positions unchanged.
Match nested annotation evidence by converted literal identity while retaining each link's authored spelling.
Check both writers before opening their sinks if an alias or inferred operand role could change the rule on reload.
Keep the literal and resource overloads independent.
Process the legacy negative data marker at its own visit using only fields already available.
Preserve the current negative assertion and deferred list handlers' ownership.
Seed diagnostic class recovery with Thing and Nothing.

Use the native callback IRI for a data-property position and for an inverse without a resource operand.
Keep the nested-inverse refusal and charge the full expression depth.
An unpublished annotation domain still consumes its statement, and a mandatory declaration cannot fit a zero-axiom budget.
Automatic Turtle blank data properties and missing inverse operands expose the same unresolved public IRI choice as legacy declarations and domains.
**DEC-145 amendment · unstable automatic Turtle callback IRIs.**
The compatibility owner's delegate selected the complete fresh native Turtle result for the demonstrated within-Rio instability.
Apply it when an automatic Turtle callback would expose an unstable blank-derived named IRI or when that operation affects dependent traversal order.
The covered operations include deprecation, annotation domains, legacy declarations, logical data properties and inverse operands without a resource.
Use one native allocation and statement history from the start of reconstruction.
Reuse captured events and the caller's cumulative execution budget.
Record these outcomes separately from exact automatic Rio matches.
Keep verified stable provider effects under DEC-154, including the redirected named-rule label.

The owner delegate also approved the combined case where a blank `owl:declaredAs` precedes or follows a named rule with a label.
Use the stable native declaration IRI and retain Rio's observed label placement with either annotation setting.
Classify this as a compatibility result.
Neither Java route returned that exact combination.
Verify the complete Rio result with only the evidenced declaration IRI substitution, retaining the original observations.
Use the same captured allocation history throughout one reconstruction.
Keep receiver routing independent of the allocation policy.

**Writer verification after `c6195ee1`.**
The compatibility owner's delegate approved one correction to the recurring writer guard.
For private compatible Java RDF storage with scoped rules, reconstruct the complete mapped document once before opening the sink.
Compare the full projected rule collection through the existing bounded structural comparator.
Use one bidirectional anonymous individual mapping across all rules.
Treat each rule side as a separate set and keep typed operands, public IRIs and annotations exact.
Keep the existing literal projection and collision proof.
Verify both real serializers and reloads, including unannotated and inferred-role cases.
Before activation in SLICE-139, resolve any serializer grammar or statement-order effects that the mapped graph and the end-to-end controls do not establish.
Keep the inactive path and the zero-rule path.
Retain imported role controls for the prepared-manager slice.

Read scoped data-property operands through the native callback before the named-only legacy check.
Filter legacy negative assertion payloads before copying values.
Check both many ineligible values and many ineligible predicates with repeated markers.
Require a new signed cumulative verdict before closing this slice.

**Live ownership and bounded selection after `7423b341`.**
Read consuming SWRL sides and atom operands from the live normalized owner.
Keep the authored detached validation views and physical list indexes.
An eligible literal predicate exposes its current resource slot.
Snapshot resource predicates before unseen literal predicates, then drain both overloads per predicate.
Keep registered disjoint class and subclass links for their owners while full expression construction is deferred.
Index the actual encounter sequence of a crowded bucket on its first selective visit.
Maintain the index across insertion, deletion and root movement, and reestablish it only when the bucket splits or demotes.
Compare selected-path work as well as yielded keys.
Use compact local ranks for equal canonical shapes in each unordered sibling group.
Retain separate body and head sets, exact terms, one cross-rule mapping and the search limit.
Measure fingerprint preprocessing against literal size and anonymous-individual count.

**Constructor authority and scoped matching after `bbc06934`.**
The cumulative verdict reproduced a consumed aliased complement resurfacing beside its replacement and quadratic writer matching state with no backtracking.
Use live canonical pending ownership for the consuming rule visitor's constructor reads.
Use the same source for a predicate lookup and for outgoing enumeration, including ordinary resource and literal operands, single slots and aliases.
Record the admitted row behind each selected value so the claim consumes that occurrence.
Retain authored provenance, detached validation, physical list constraints and explicitly shared validated uses.
Compare consumed-only, replaced, unchanged and mixed-role constructors against the released reader.
When no recognized operand survives an ordinary class-atom read, reuse the existing Java error-class allocation.
Keep exact named IRI equality when a generated recovery class and an authored class have the same IRI.
Compare relative allocation only for verified generation-only identities.
Leave the later constructor parity and activation milestones in their original slices.

Use one reversible forward and reverse mapping for scoped rule comparison.
Restore candidate availability and both mapping directions at each failed search boundary, including nested branches.
Retain exact matching across rules, separate body and head membership, the search limit and cancellation.
Measure successful and unsuccessful matching state, including work before backtracking, through real Turtle and RDF/XML saves.
At 256, 512 and 768 anonymous operands, count active state and mapping and candidate operations.
Retain a forced backtrack, a non-bijective refusal and a search-limit control.
Keep the earlier five dispositions and public no-drift gate in the same verification run.

**Constructor lifetime and public isolation after `bfa3c3e8`.**
Keep typed live selection and consumption separate from physical authored validation.
A completed consuming constructor may satisfy a later detached validation for the same document, physical owner and constructor kind.
Verify the shared head and cell limits independently and charge cached expression height at the later use.
A detached or failed acquisition can never satisfy a consuming claim.
Check both orders, replaced operands and shared complete heads through the direct and manager routes.

**Complete validation and recovery after `fa49d3a8`.**
Keep recovery results in the ordinary result cache without certifying the original expression.
Publish a completion record with relative height only after the actual physical constructor and its dependencies validate.
Compare the live and detached typed selections before each constructor claim, including absent alternatives.
Check duplicate restriction markers even when streaming has already taken the optional marker.
If the selections differ, preserve the live result and require independent detached validation.
Run authored validation when the consuming result, or any of its dependencies, only recovered.
The consuming conversion of an oversized typed cardinality to zero invalidates the completion proof.
Keep the consuming value and its relative depth.
The detached reader validates the original authored cardinality through its supplied factory in either reader order.
For this private checkpoint, verify the conversion, enclosing completion and cache-hit guard on signed bytes alongside the existing cardinality boundary and detached-validation tests.
At this checkpoint the combined supplied-factory regression remained unverified.
The later SLICE-138 tests at `c59b7c1f` satisfied the activation condition without a waiver.
Retain the missing-rest refusal and the exact list-length and expression-depth failures in both encounter orders.
Apply one operand-kind selection to both constructor readers before checking cardinality.
Detached selection reads the authored view without taking a claim and preserves the physical graph checks.

**Immutable authored inputs after `dcfe46f6`.**
For documents with a detached reader, record its typed special operands from admitted occurrence order before claims.
Keep first values for ordinary resource and literal constructors and the last value for replaceable resource slots.
Retain XML body and head rows on each named rule's original owner before redirection.
Validate an inverse with its authored first resource and the original depth contract, independently of any live cached value.
Lend a completed constructor only when these typed inputs and validated descendants agree.
Keep live claiming and callback fallback behavior for consuming readers.
Verify both ownership orders, both source forms, malformed physical lists, and ordinary and missing inverse controls.

**Bounded detached work after `908bab73`.**
Query the finite historical type aliases and the exact SWRL rule type directly from the source index.
Keep cancellation independent of the number of unrelated predicates.
Reuse a validated repeated facet within one physical list in either reader and continue to check each cell.

**Original XML identities after `62f0a82c`.**
Document-wide validation uses the original admitted identity of a physical subject.
Keep dispatch, pending claims and payload suppression on the receiver selected by XML redirection.
Project reifier markers to their authored subject before reading the original indexed links.
A named chain endpoint can recover only when no physical first or rest link was admitted for it.
Retain sparse presence for redirected links without copying their values into the original receiver's list.

**Physical edge identity after `2180276f`.**
Apply original admitted identity to both ends of a physical validation edge.
Preserve the authored rest endpoint alongside its canonical dispatch value.
Check physical named-tail links and report termination diagnostics with the exact authored IRI.
Match rule reifiers on the authored annotated-source identities before aliases can collapse distinct sources.
Keep canonical predicate selection and converted literal matching for annotation values.

**List heads and reifier field cardinality after `005407ba`.**
Read the authored head before using a scoped list cache or recognizing the exact RDF nil term.
Use the existing physical head to identify shared uses and retain canonical values for dispatch.
Count distinct original heads within each selected field before canonical aliases can merge them.
Keep live head conflicts only for the lifetime of the selected statement.
For recognized reifiers with an available authored source, require one property and one target after the established conversions.
Validate the property IRI and both field counts before selecting an annotation match.
Retain the distinction between unsupported nesting and malformed reifier fields even when annotation publication is disabled.

**Semantic ownership after `4511e2a5`.**
Use the authored subject and head with the canonical predicate and selected graph for scoped list ownership.
Compare constructor choices with the same projection, preserving the original statement for validation and diagnostics.
Equivalent aliases can share a complete list, and distinct heads still compete for each physical tail.

Claim each facet once within a physical restriction list while checking every cell.
An independent list must read its own surviving operands.
Hold the distinct-list case where Java returns a zero-facet datatype restriction for SLICE-136–137 model qualification before SLICE-139 activation.
Retain the private lost-acceptance evidence for this case and the existing public factory minimum.

Use the typed resource or literal store before checking alternative operand counts, including aliased predicates.
Retain independent literal assertions and validation of physical lists.
Scope the stricter RDF list type-marker claim to the private reader.
Verify the old inactive reader's two axioms at a two-axiom ceiling, with a named resource marker control.
Compute restriction-list presence once per owner in immutable diagnostic evidence, including absent lists and canonical aliases.
Measure both consuming entries at 128, 256 and 512 operand rows and preserve their models and diagnostics.

### SLICE-136 · Resolve restrictions from evidence available at the visit

**Trace** — REQ-131/134, AC-131/134, QA-131/134, DEC-148.
After 135, the mapping maintainer carries E1, E2, E4, E5 and siblings to exact structural results.
Use the same stream and pending stores for every reader.
The signed implementation base is `f916a974a4e84a04bcac4bd2313ab205fbb5bf53`.

The cumulative review at `c125be685e90835e78d9ed47d31151a5b47e82cd` found that a separate ordinary constructor could lose live operands already claimed by a consuming rule.
The separate constructor also disagreed with the rule reader on grammar and limits.
Use one attempt-local consuming typed reader across eager, rule and ordinary visits.
Keep ordered matching and pending claims in the Java traversal and reuse the existing typed construction and validation.
Detached validation may borrow an equivalent positive completion under the prior rule and never supplies a consuming result.
The cumulative review at `78e8e9f1` confirmed that eager consuming values and detached completion proofs need different lifetimes.
Keep the eager value and its relative depth for later consuming readers.
Allow detached certification only after the authored inputs have finished arriving, and establish it during validation of the exact selected typed operands.
A cache hit alone cannot certify authored inputs.
During streaming, consuming reads use only admitted live keys and physical list links.
Use constructor-specific eligibility before the existing selected-operand validation and resource checks.
The cumulative review at `e2bfc96c` reproduced a late conflicting list cell that an earlier eager construction could bypass.
Keep the eagerly selected value and height, and retain shared references to its physical list dependencies.
At the first later consuming use, verify those dependencies against the finalized physical list index.
Keep accepted-use diagnostics separate from visit-time allocation, matching, and validation.
The cumulative review at `6b5d439e` demonstrated that independent data-range acquisitions must not share a term cache with completed class values.

| Input            | Independent consuming visit                                                                                                                                               | Reuse of a selected value                                                                                                                                           | Detached validation                                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Class expression | Apply the ordered live matcher and recover a recognized unmatched expression. Claim only the selected inputs.                                                             | Reuse the Java class value, including its recovery identity. Recheck relative depth and any provisional physical dependencies before applying accepted-use effects. | Validate authored shape and exact inputs. Borrow only a completed equivalent positive proof, with its height.                                                    |
| Data range       | Require current datatype evidence for the named shortcut. Otherwise select from live inputs on each visit, including nested members, and claim only the selected operand. | The enclosing completion retains the particular typed range it selected, with that acquisition's height and effects. A later acquisition cannot replace its proof.  | Use the same physically validated native Boolean factory operation. Read authored input independently and never claim live rows or lend an unpublished recovery. |
| Typed child      | Charge the property or expression level before construction, including named data property children of literal restrictions.                                              | Charge the cached height relative to the new use. Accepted effects register diagnostics and independent uses, not property dispatch roles.                          | Charge the same levels without publishing use effects.                                                                                                           |
| Physical list    | Validate selected first and rest occurrence identities, length, ownership and cancellation. An eager non-nil tail warning remains provisional.                            | Check finalized physical dependencies before publication. Keep the chosen value and defer terminator warnings until accepted use.                                   | Validate authored physical edges without consuming or publishing warnings for an unpublished construction.                                                       |

Use the native source-preserving factory only for private Java data intersections and unions after validating the physical list and its operands.
The released explicit Turtle observations for the historical two-rule depth control establish independent acquisitions in both owner orders.
The shallow-first order reaches depth 2 with a later recovered datatype, and the deep-first order reaches depth 3 with the initial double complement.
The shared-class control retains its selected data complement and reaches depth 3 in both orders.
The cumulative review at `a2a74c3a` confirmed that the selected `owl:onDatatype` occurrence must reach the restriction builder without a second live lookup.
Pass the chosen row to the typed child operation and preserve the released anonymous-base callback without taking its facet-list link.
Prove optional detached equivalence before claiming operands through typed absent, singleton or ambiguous summaries.
Build the authored summary once and compare the sole original occurrence where one exists.
Ambiguity declines the loan and still permits consuming first-match construction.
The cumulative review at `6c007680` found further gaps in constructor eligibility and typed claims.
Determine object quantifier eligibility from the selected filler and the restriction node's own role before requiring the property during construction.
Record anonymous class recognition at an effective class declaration, including RDFS and prior-field declarations.
Count only resource members when selecting a disjoint-property list, and leave literal assertions to their own handler.
Direct facets depend on the selected datatype restriction and the absence of an explicit resource list.
Claim the finite constructor type markers by key instead of walking unrelated types after every independent acquisition.
The tests distinguish the released Java observations from the JS physical-head cardinality and caller-limit requirements.
The cumulative review at `99bedb57` distinguished live class membership from authored anonymous class recognition.
At the accepted ordinary named union or intersection visit, the typed list reader establishes class membership before reading each resource member.
Keep existing datatype membership and use the selected edge once for the equivalent-class axiom.
Legacy `owl:declaredAs` and `owl:DeprecatedClass` identify anonymous class operands at their effective visits.
Keep the declaration callback or deprecation annotation behavior of those visits and preserve their distinct dispatch effects.
The pinned explicit Turtle controls cover both visit orders, unlisted members and annotation suppression without equating independently allocated recovery identifiers.
The cumulative review at `d242826a` confirmed that nested Boolean operands of named complements and deferred named disjoint unions need the same member evidence.
Read selected class members at their ordinary owner visit, including within a typed child expression.
Complete supported named complements and retain deferred disjoint union emission and its source edges for SLICE-137.
Verify distinct original resource heads associated with the selected named list edge before a claim can clear their physical occurrence metadata.
Preserve the current JS normalization for a single genuine nil or exact repeated nil in this slice.
The released JVM refuses empty operands in those cases, so qualify that compatibility difference before activation.
The cumulative review at `6699406b` separated three decisions at an ordinary class owner visit.
Run inherited eligibility effects on the copied snapshot visit.
Check whether the exact selected resource edge is still live before constructing or claiming it.
Skip an unavailable named list event without substituting a later event or reporting physical count zero.
A live event with multiple physical spellings still fails before any claim or nil shortcut.
Visit distinct live values separately.
The recursive two-union fixture deliberately retains the private JS result with one declaration, one equivalence and no residual.
The released explicit route refuses empty operands and the automatic route refuses a datatype used as a class expression on the same input.
Track this exact divergence alongside the generated-head and genuinely shared labelled-head controls for SLICE-137, and resolve it before SLICE-139 activation.
Visit both typed operands of eligible ordinary `owl:disjointWith` in their scheduled order.
Preserve existing streaming handling and retain ordinary disjoint emission and reifier settlement for SLICE-137.
Keep list-terminator warnings with the selected acquisition until an accepting use.
Physical validation, allocation and role effects still run for a deferred owner.
This rule applies equally before and after the end of input.
An observed `owl:AllDisjointProperties` member contributes to live dispatch roles in SLICE-136.
The deferred owner supplies no structural diagnostic evidence until its axiom is accepted in SLICE-137.
An independent accepted use of that member still supplies its own diagnostic evidence.
Use one acceptance operation for the logical object and data branches of subproperty, equivalence, functional property and domain.
Record only the named property operands after successful axiom construction and transaction admission.
Keep equal-operand suppression, annotation fallbacks and deferred observations outside that operation.
Keep dispatch membership, residual significance and independent property category evidence separate.
Suppress self-evidence only when the consumed existential selects the exact property and filler events that established its data role and no independent source supports it.
After a data subproperty axiom is admitted, record the accepted data use of both properties and retain it through characteristic and inverse settlement.
Resolve range diagnostics and rule property categories with effective class and datatype declarations from their firing visits.
Keep declaration lookups separate from inferred roles and the prepared raw evidence index.
Stage effects for conditional class equivalences and publish them only after a distinct axiom is admitted.
Check the selected category of each admitted property equivalence against the resolved category of both operands.
Record effective class and datatype facts for anonymous operands at the same declaration visit without emitting a blank declaration axiom.
Keep anonymous facts scoped to the current document and separate from named IRI facts.
For an admitted property equivalence, consult independent implicit object evidence only when the operand has no declared or resolved category.
Validate the modern and legacy complement resource fields independently in detached data ranges.
Keep one complement family with modern precedence when both fields contain one resource.
Settle unresolved equivalence warnings after admitted logical subproperties establish independent endpoint evidence in the opposite category.
Apply the same warning contract to either direction when the private reader admits the equivalence.

| Diagnostic decision          | Evidence and precedence                                                                                                                                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Residual significance        | Use accepted structural evidence without importing it into rule annotation eligibility.                                                                                                                                       |
| Equivalence category         | Use the resolved or declared category, then accepted subproperties and finally independent implicit object evidence. Accepted support of both categories includes the requested category and produces no equivalence warning. |
| Data-property class range    | Retain unresolved object range candidates until accepted subproperty evidence is complete. Keep the original warning terms and the visit-time model.                                                                          |
| Resource annotation recovery | An admitted logical subproperty or a handled annotation subproperty to a known annotation target qualifies its named subject. Apply recovery before literal fallback, including when annotation publication is suppressed.    |
| Scoped rule operand          | Only consuming rule use contributes rule-specific eligibility, even when the operand value was first cached by an ordinary reader.                                                                                            |

Preserve the released dispatch result when source order changes accepted data links to object links.
Apply the JS diagnostic contract to each admitted result and retain earlier independent warning evidence.
Keep independent data evidence for characteristic and inverse diagnostics separate from the data operands of consuming SWRL rules.
Record deferred local effects and links to nested records in encounter order.
Replay one effect channel at a time after validation without copying child records or changing their claims.
Match legacy property chain presence in either pending root before requiring a resource head.
Keep Java signed-integer cardinality recovery and mixed list operand conversion scoped to the consuming reader.
Apply Java digit-string overflow recovery only after consuming selection and lexical eligibility.
Each consuming list charges its physical cells before retaining members of the selected kind.
Listed facets use released priority and claim only the selected live facet occurrence.
Retain the actual physical arity of every filtered native data Boolean.
Settle assertion, range and equivalence warning candidates in their original visit positions.
Resolve predicate evidence independently of subject eligibility and suppress displaced fallback warnings before publishing.
Append surviving anonymous literal fallbacks in their established final phase, after property-wide recovery and before residual reporting.
Keep declared categories, admitted logical endpoint categories, grounded annotation endpoints, and independent consuming data uses distinct.
Grounded annotation predicate evidence excludes undeclared warnings for both resource and literal assertions.
Reserved literal assertions may qualify for object-property-literal diagnostics without qualifying for undeclared annotation recovery.
Settle unresolved characteristic warnings after admissions.
An accepted data subproperty and grounded annotation subproperty together produce no characteristic reuse warning when there is no declared category.
Use grounded annotation endpoints for residual significance without publishing a dispatch or rule role.

The cumulative review at `761033f6` found seven diagnostic differences on inputs with the same model and residuals as both the fixed public base and the private predecessor.
The cumulative review at `983dd087` exposed propagation through the wrong kind of link, split characteristic ordering and four remaining warning-contract gaps.
Build one document-local diagnostic projection after admission.
Use undirected connectivity only for handled named annotation subproperties, including links handled when annotation publication is off.
Ground each connected annotation component from genuine effective or resolved annotation evidence.
A domain fallback, an unseeded cycle, the link itself and an operation's requested object category supply no seed.
An admitted logical subproperty contributes its actual category to its own endpoints.
Combine an endpoint's local logical categories and grounded annotation support to distinguish absent, unique and mixed support.
Use independent declarations or resolved categories first.
Keep the existing consumer-specific evidence rules and keep the projection out of dispatch, construction, claims and rule-category resolution.

The cumulative review at `30bf4603` distinguished declaration membership from its resolution and identified accepted-use evidence with different permissions for separate warning consumers.
Keep one document-local set of evidence.
Use accepted consuming effects for data predicate knowledge and keep independent accepted data as a distinct source for category conflicts.
Do not let a self-inferred existential supply independent opposing evidence or scoped-rule eligibility.
Collect assertion recovery eligibility from handled claims before resolving dependent warnings.
Reuse one property-wide recovery decision for deduplication, diagnostic evidence and warning publication.

| Consumer                   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assertion recovery         | Resolve predicate evidence before checking the subject. Preserve the punning notice on genuine dual annotation and object declarations, including when object wins resolution. A declared or confirmed consuming scoped object category takes precedence over transient annotation suppression. Preserve genuine annotation declarations on the predicate. For a handled literal annotation, an admitted object range takes precedence over scoped data fallback when typed link evidence is absent or uniquely object. Declared or resolved evidence retains priority, and data, grounded annotation or mixed link support retains its earlier behavior. With no stronger predicate evidence, use an accepted data operand, including a consuming existential whose own visit inferred the role. Preserve mixed-link, actual rule-use, reserved and fallback controls. |
| Residual significance      | Include grounded annotation and admitted named logical-subproperty endpoints as known predicates. Keep the existing accepted structural subject ledger and scoped-rule evidence distinct. Preserve the surviving original residual and its owner.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Property equivalence       | Use the resolved or declared category, then the admitted requested logical category, then opposing local logical evidence. If logical support is absent, use grounded annotation before implicit object evidence. Preserve both directions and the unseeded and requested-category controls.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Characteristic and inverse | Resolve the requested object category from declared or resolved evidence first. Otherwise a named, admitted object range, independent accepted object support or mixed link categories suppress an inferred conflict. Sole grounded annotation support or independent data support can produce reuse. The operation's own implicit object effect never cancels a conflict.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Named `owl:hasSelf`        | Use the declared or resolved category first, then named admitted object range evidence and the existing typed link category. Object and mixed support block weaker evidence. With no such category, use independently accepted data or an actual handled assertion that qualifies for property-wide undeclared annotation recovery, including annotation publication off. Only an accepted consuming use publishes the warning. Keep cached-once, detached, unused, failed and equality-suppressed behavior.                                                                                                                                                                                                                                                                                                                                                            |
| Sole functional object     | Use the declared or resolved category or unique typed support. Keep the existing dual-role punning notice and declined and data-only behavior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Accepted object range      | Warn only for declared or resolved data or otherwise unique typed data support. Keep the original warning terms and position.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Warning order              | Queue each accepted distinct characteristic in encounter order and place pre-report candidates after declaration reporting. Reserve positions for later visits in the same ordered sequence. If an accepted self use depends on a later property-wide annotation recovery, publish its reuse warning after that recovery. Preserve the visit order of unrelated warnings, inverse order and the final anonymous fallback phase.                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Apply these rules to the exact dual and transient annotation controls, the two grounded equivalence directions, the accepted self and independent data controls, and both equal-model resource assertion witnesses with and without `owl:hasValue`.
The older public refusals and changed-model controls do not establish warning parity.
Keep the local model and original residual on the linked predicate-significance controls, even though the public reader consumes the assertion.

Retain the undeclared-predicate warning on both reverse-late links handled as annotation fallbacks.
In the mixed bridge, a local object subproperty on `p` competes with grounded annotation support at `p`.
The independent annotation link from `q` to the declared seed still grounds `q`.
Keep only the undeclared warning on `p` in both orders.
The fixed public reader's extra undeclared warning on `q` remains an approved diagnostic difference on the same model.
The earlier self-restriction exception applied to the SLICE-136 model, which suppressed the equal equivalence operands.
SLICE-137 admits the native singleton and applies the accepted-use diagnostic once.
Preserve both characteristic orders, the declaration-punning phase and the earlier characteristic-before-literal control.
The cumulative review at `c66ed99b` confirmed that a genuinely accepted object range supports requested-object reuse settlement for self, characteristic and inverse uses.
Record that fact at successful range admission.
A provisional range observation supplies no such evidence.
The explicit-data neighbor keeps its range warning before its self reuse warning in private visit order.
The fixed public reader publishes those two warnings in reverse order.
The cumulative review at `db2478c8` found a missing literal warning with an admitted object range and a consuming data `owl:hasValue` or `owl:allValuesFrom` rule operand.
Use the recorded range fact only for the literal warning in this assertion case.
Preserve the undeclared-predicate decision, resource assertions, roles and claims.

Verify the seven original cases in order: no extra warning for an independently supported data predicate, an OWL-significant residual on a grounded annotation chain, annotation-to-object inverse reuse, no characteristic reuse on mixed object and data support, data-to-object reuse on an accepted self restriction, undeclared-predicate recovery on a mixed literal predicate, and characteristic reuse before the later literal warning.
Compare complete ordered diagnostics, models and residuals across both readers, both input forms and both warning and annotation switches.
Retain the prior 1,024 diagnostic observations and the paired tests for order, grounding, ties, explicit precedence and accepted versus suppressed construction.
Keep projection and warning work linear in vertices, links and candidate uses, with cooperative checks and no quiet-mode warning ledger.

Select live facet operands separately for each physical cell and classify disjoint properties from the first physical cell before retaining members.
Use the same signed decimal grammar for matching and selected compatible string conversion.
A validated mixed data Boolean can retain a single typed member through the private native factory path.
Record the actual physical cell count and preserve the wrapper kind.
One physical cell or zero retained operands does not qualify.
Keep the foreign factory and writer activation constraints.
Singleton data Booleans reconstructed this way round-trip in ordinary Turtle and RDF/XML axioms.
Before activation, qualify SWRL serialization of those values and supplied factories whose constructor still requires two distinct members.
Both RDF writers currently refuse a scoped rule with a singleton data Boolean before publication.
For a plural-only `owl:onProperties` restriction, validate the physical list without claiming its link or cells.
Then use the released Java 5.5.1 no-match result and retain the unparsed property-list link.
Explicit Turtle and automatic Rio both return this recovery for the rule, subclass and object-property range controls.
Retain the public reader's existing multi-property range construction while the traversal is private.
Qualify that deliberate model change before activating the traversal in SLICE-139.
Qualified and unqualified minima require property membership at both ordinary and SWRL visits.
The released explicit Turtle results recover to an error class without that evidence and retain the unused numeric operands for annotation handling.
The slot and bucket controls supply the corresponding property declaration to exercise successful typed consumption.
Translate disjoint-property members at their scheduled owner visit before ordinary links.
SLICE-137 still owns disjoint axiom emission, reifier interleaving and quota settlement.

- Keep simultaneous class, datatype and property memberships with origin and effective visit.
  For inference check class of object, datatype of object, class of subject, datatype of subject, in that order.
  Retain the inferred target as well as the property evidence.
  Run E4 with Thing and declared A, the dual equivalent-class variant and the grouped neighbor.
  The new data role must disappear where only class evidence is justified.
- Exercise the current `onProperty` slot and earlier `onDataRange`, ranges, equivalent classes, inverse and characteristic inputs.
  Contrast existential with eager universal translation.
  Test the restriction node's own object role separately from the property's role.
  The expression matcher and triple handler have distinct end-of-input conditions.
  Once translated, a cached eager restriction cannot change when a later slot is overwritten.
- Test the declaration field trio with no axiom marker and after repeating the last field.
  Inspect the prior fields before storing the current occurrence.
  Vary order and declaration kind.
  Observe the first declaration and the next typed reader's view.
  Feed the proven declaration behavior into discovery in 138.
- Preserve the released link asymmetry at source time and superproperty fallback at final dispatch.
  Use real endpoint evidence including translated disjoint members.
  A data-only existential supplies a sibling data cardinality.
  Independent object evidence can instead require an object minimum.
  Cover literal assertions, qualified and universal siblings, reserved predicates and object/data pairs.
  Run the three restrictions in E1 over the same undeclared q in the stated order.
  The qualified minimum, existential and universal must all be data restrictions with zero residuals.
  Retain the distinct declared-object control where the existential is data and the universal is object.
  The lax object matcher can inspect the role of the restriction node itself.
  Moving that test to the property in the slot is observable and incorrect.
  Include equivalent properties and both orders of the link.
  An axiom-local data use must not invalidate an independent object chain.
- Reuse typed children and validators.
  A dual named filler, inverse, nested complement and cache hit all owe the same relative depth check.
  Compare direct observations at 1 and nested at 2 against limits 0 and 1 and the accepted neighbors one higher.
  Do not convert a limit failure into a syntax recovery.

**Exit.**
Verify every [streaming and typed control](../designs/java-rdf-traversal/verification.md#handler-and-manager-controls) through construction.
Keep existing declarations and diagnostic vocabulary.
Check that the selected roles have identical effects with unrelated additions that the JVM proves immaterial.
Treat an input change as a fresh Java observation, never as an assumption of order invariance.
Retain the pinned distinct-list observation for SLICE-137 model qualification.
The released result contains a second datatype restriction with zero facets.
The current model still requires a facet in the public factory, and the consuming reader refuses the second list after the shared facet has been claimed.
Resolve the private model and writer checks before SLICE-139 activation.
The anonymous restriction node declared as an object property matches Java through direct reconstruction.
Manager preparation in both the signed base and the private implementation refuses that input before reconstruction.
Carry both source forms into the SLICE-138 discovery checks before activation.
Structurally equal class equivalence operands consume the pending link without emission in this private checkpoint.
The released JVM can emit singleton equivalence for a named self-link and for distinct blank nodes with equal constructions.
It can also emit singleton equivalent object or data properties, including two equal inverse constructions.
Translate and claim both property operands before suppressing the equivalent singleton in this private checkpoint.
Verify that representation using the existing source-preserving factory in SLICE-137, including quota, annotation and storage.
Resolve it before SLICE-139 activation.

### SLICE-137 · Settle reification, lists and axiom admission together

**Trace** — REQ-130/132/134, AC-130/132/134, QA-130/132/134, DEC-145/146/148.
After 136, the mapping and model maintainers demonstrate E6–E8, J3 and J6–J9 on the owned and foreign routes.
DEC-146 requires the labelled E6 refusal on the Java-compatible RDF path.
Verify both successful controls in the same run.
Q2 governs acceptance of variable observations.

Process reified bases and disjoint owners in their actual common pass.
A reified chain can establish roles before ordinary readers.
An ordinary chain cannot backdate them.
A completed reified functional type stays completed.
An unconsumed direct type can retry at its later ordinary visit.
No direct source means no invented leftover.
Reuse detached-target matching and typed construction.
Keep missing, ambiguous and different targets visible.

Read the first member for the list choice, then apply member effects during translation.
Consume resource first and rest.
Read literal first without removing it.
Keep nil, sharing, arity, depth and cycle rules.
Revisit unshared heads against surviving state.
A real shared-head cache hit across translator kinds must not repeat member effects.
Compare J9's mixed pair, the labelled E7 permutations, labelled E8 and generated E8 in both syntaxes.
Apply the existing disjoint-property reuse diagnostics only once a typed list axiom is admitted.
J8 reports the declared data property used in an object list.
Labelled E8 and J9 report the object member reused by an admitted data list.
This evidence is local to disjoint-list diagnostics and residual significance.
Require a reconstruction `OWL_SYNTAX_ERROR` for the pinned generated-list reuse input that both released Java routes refuse.
Keep the valid explicitly shared complete labelled head and independently live lists.
An unavailable copied claim alone does not establish invalid list ownership.

Track the attempt's last addition even for a duplicate or withheld annotation axiom.
Keep the reifier's original payload separate from pending annotations.
Resource dispatch clears unused payload.
Follow the literal overload independently.
Reading a reifier can consume a label without consuming its base.
A duplicate changes the last addition even when output size stays constant.
Suppressing annotation output does not undo that addition.
Exercise each case separately and check the exact removal key.
Equivalence emits object then data and shares annotations.
Disjointness emits data then object and functional typing emits object then data, draining separately.
Record the actual last addition, including the second unannotated output.
Redispatch may select an unrelated earlier annotated base for removal.
A matching J3 reified operand can fall through to a declared object assertion even for dual declarations.
Select a negative property assertion's resource and literal fields through their own pending lookups, including the supported RDF legacy fields.
Claim only the selected typed occurrences and retain the unused overloads.
Preserve literal axiom targets and nested annotations on logical payloads with and without standalone annotation axioms.
Keep the scoped SWRL annotation rules and the retained structural residual of an ordinary nested annotation.

Compare the [labelled E6 input](../designs/java-rdf-traversal/evidence.md#reification-header-and-typing-probes) with both neighbors.
When the labelled reifier checks for a last axiom and none exists, require `OWL_SYNTAX_ERROR` before ordinary retry.
Removing the label yields the chain and functional object q.
Prepending class C instead yields those two unlabelled axioms and the class declaration.
Preserve the JS error category and causal detail without manufacturing a Java stack.
Keep the original source position when available.
Force the labelled refusal with a second parser available.
Require an error from the reconstruction call after parser selection has returned.
Do not pass E6 by raising the same error during discovery, where a parser error can trigger another attempt.
A prior axiom from a different document cannot satisfy this load's postcondition.
No parser reselection, partial publication or leakage of a previous document's last axiom.

**Axiom limits.**
Track distinct nonempty annotation sets V for each unannotated structural key.
Also track base presence B and scheduled base removal D.
Charge `size(V) + (B && !D ? 1 : 0)` at settlement.
Update all affected families and the single running total atomically for a settlement.
D can precede B in J6.
Retain it until completion.
Keep only the unavoidable lower bound for an unsettled replacement.
Do not assume a future removal without evidence.
Reject at the earliest justified admission and verify the exact count before transfer.
Exercise both replacement orders, unrelated removal, duplicate, two variants, withheld annotation and a surviving base.
Never construct two full ontologies or publish speculative callbacks.

**Prove admission at the real writer.**
The translator transaction, the manager's `ParseTransaction` and `OntologyBuildBuffer.add` can all enforce limits.
The built-in receiver replaces its axiom table on transfer.
Adding tentative values to a receiver and then transferring another table can lose or double-charge output.
Keep each unsettled family under one private admission owner until its effect is known.
Reserve against the same budget as settled values.
Transfer the final table once, or deliver surviving individual values once on the foreign path.
Never mix those paths for the same attempt.

| Minimal history for key K                                                    | Settled result                                                     | Test at the boundary                                                                   |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Base, then annotated variant whose handler schedules base removal            | Only the annotated variant survives.                               | At cap 1, replacing the base must succeed without a transient charge of 2.             |
| Annotated variant schedules removal before a structurally equal base arrives | Late base stays suppressed.                                        | At cap 1 the result is identical, including the annotation.                            |
| Identical variant twice, then one distinct annotation set                    | Duplicate has no extra charge. Two variants survive.               | At cap 1 the distinct survivor fails. At cap 2 compare both annotation sets.           |
| A second unannotated addition prevents the expected removal                  | Count the unsuppressed base as well.                               | Do not grant capacity for a hypothetical later removal.                                |
| Last addition belongs to another family                                      | Reconcile that family's removal and the current addition together. | Check identities, running total and callback order, even when total size is unchanged. |

Interrupt before settlement and after final admission but before manager acceptance.
Observe that the receiver never takes an incomplete buffer.
Verify the exact same public structures and first justified refusal on both construction paths.

**Exit.**
Match an independent small surviving-set calculation after each operation.
J6 must return the annotated chain and functional object q at cap 2.
J8 must retain the annotated functional data reading at cap 4.
Each case must fail one lower for the right reason.
Check that annotation suppression preserves eligible payload, consumption and the sole pending type where applicable.

**Representation decisions.**
On the private native source-preserving path, admit singleton class and object/data property equivalences from both actual validated operands.
Deduplicate after selection and claim, and publish the admitted-use evidence once.
For the approved equal `owl:hasSelf` case, keep the datatype-property declaration and singleton equivalence at cap 2 with no residual.
Require one data-to-object `RDF_PROPERTY_CATEGORY_REUSE` with warnings enabled, including when standalone annotation axioms are disabled.
Keep the quiet, distinct-operand, detached, unused, failed and unsupported supplied-factory controls.
Qualify native singleton equivalences through both RDF writers and readback.

A distinct list whose facet owner was already consumed can construct the native zero-facet restriction established by the released result.
Keep the ordinary factory minimum and the repeated-cell and genuinely missing-facet controls.
Until a compatible RDF representation is qualified, both RDF writers must refuse the private zero-facet value before opening the sink.
Keep this storage difference and unsupported supplied-factory representations visible at the activation gate.
The original SLICE-136 observation remains unverified on its own commit.
SLICE-138 supplied later runtime evidence at `c59b7c1f`.

Use the released source and public probes recorded under `JAVA-RDF-137-AXIOM-ADMISSION-AND-LIST-OWNERSHIP` in [the provenance register](../provenance/provenance.json).
The small admission oracle, reconstructed axiom and residual assertions, actual manager transfer, and native representation tests cover distinct boundaries.
Keep the public gate inactive and carry manager discovery and installed-package activation to their owning slices.

**Cumulative review correction.**
Preserve the exact pending base event when redispatch can claim it.
A reified individual relation or named disjointness can redispatch after streaming has emitted its bare axiom.
Keep stale snapshots, well-formed detached nonmatches and malformed reifier fields distinct.
Count the recognized source's property and target fields and enforce the named-property check before matching.
Use the canonical predicate for lookup while retaining the authored rows for physical validation and coordinates.
Index asserted chain candidates before comparing detached copies and reuse exact suffix identities across the comparison.

Use one physical list-cell ownership table for consuming and authored validation paths, including SWRL sides and plural restriction operands.
Allow the established complete shared head and refuse different heads competing for the same tail.
Keep each completed list's physical and nested dependencies in the existing effect records so reuse can validate a previously unseen late conflict and publish deferred effects on acceptance.
An empty list does not contribute a prospective member depth.
Retain typed minimum-arity refusals on class and individual axiom lists.

Use the actual annotation-relationship visit order to select one matching nested owner on native and automatic Turtle paths, as observed in the released load.
Consume the applicable child payloads and keep the original structural residuals.
The fixed public reader attaches both comments in the two-owner control, while released Java attaches a single comment in each order.
This is a deliberate Java-profile migration difference in the affected lane.
Keep the scoped SWRL exclusions.

Check cancellation after a supplied factory returns and before admission or replacement settlement.
Publish singleton self-use diagnostics once for equal admitted operands while retaining diagnostics for independent accepted uses.
Record successful negative assertions and pairwise disjointness for the relevant structural and category diagnostics.
Preserve the n-ary operand encounter order and use resolved or declared category evidence before list-local support.

The released Java writers fail when storing the verified restricted class singleton, and its bare RDF self-link loses the axiom on readback.
In private compatible Java RDF storage, use the shared mapped-document reconstruction for affected singleton equivalences and scoped rules.
Require the projected structures, annotations and consistent anonymous mappings to survive before opening either sink.
Return `ONTOLOGY_NOT_REPRESENTABLE` for a lossy projection without generating a declaration or type marker.
Verify accepted declaration and ordinary subclass anchors through both actual serializers and reloads.
Keep exact serializer-order qualification at the activation gate where it remains unproved.

**Recurring-design disposition at `e32ec203`.**
Resolve a reifier into its authored matching evidence, converted dispatch operands, exact live event if present, and match kind.
A current slot value supplies the live event only when its operands agree with the represented statement.
Keep the slot's existing destructive claim behavior independent of the value used to construct the axiom.
Use the authored subject and canonical predicate to prove the base, and the converted subject for actual redispatch.
The named and blank `daml:Thing` controls each retain a bare authored subclass and an annotated converted subclass, with no residual.
An ordinary stale snapshot cannot resume construction, while an independently validated reifier can apply another payload to a completed operation.
Both annotated `owl:disjointUnionOf` variants survive at cap 2 and fail at 1.
In both released routes the measured named `owl:unionOf` and `owl:complementOf` handlers each produce one bare equivalence and zero residuals, including at cap 1 in JavaScript.
The two labelled variants returned by the fixed public JavaScript reader are a migration difference for those named handlers.
Keep exact matches silent and publish the established flat-detached or repeated-expression recovery diagnostic once on successful admission.

Validate field identity and cardinality before any destructive claim.
Keep a missing optional source unhandled and refuse multiple distinct authored sources.
Require one target and one property IRI for ordinary and nested reifiers with a recognized source.
Count competing `owl:members` and `owl:distinctMembers` resource heads before taking an `owl:AllDifferent` list.
Validate the selected typed negative assertion field without taking its unused resource or literal overload.

Preserve the released consumption of source-related child payloads independently of nested attachment.
A nonmatching valid child keeps its source, property and target residuals while its comment is consumed.
Only attached children contribute an annotation-depth level, so the nonmatching control succeeds at depth 0 and the matching control needs depth 1.
Retain ordered owner selection, source-related consumption, physical validation, cancellation and cycle checks.

Keep an active list acquisition distinct from a completed reusable head and from physical cell ownership.
Reject recursive acquisition before taking any member or rest link.
Keep shared typed subtree identities and relative depth facts for detached expression matching, without copying descendant provenance for every asserted candidate.
Materialize occurrence provenance only on paths that use it and keep ambiguity and exclusivity checks independent of shape equality.
Retain the one-axiom and six-residual controls at widths 32, 64 and 128 with bounded aggregate work in each reader and source form.
Preserve the order and multiplicity of effects within an admitted singleton operand.
Reconcile only corresponding effects between the two equal operands and keep the shared-record once-only behavior.

**Paired disposition at `6e800d1f`.**
The named intersection case also returns one bare equivalent class in both released routes, even with two reifiers.
Apply the measured named handler policy to intersection alongside union and complement while retaining the two disjoint-union variants and ordinary `owl:equivalentClass` behavior.
The ordinary nested owner relationship uses the converted source as observed in the release.
A lone DAML owner leaves all four child residuals, including its comment, and succeeds at annotation depth 0.
When a separate converted owner exists, attach the inner comment there, retain the three converted structural child statements and require depth 1.
The fixed public reader's authored attachment is a migration difference.
Use the authored identity separately for physical matching, scoped SWRL ownership and source cardinality.

Count distinct authored RDF sources on the selected modern or legacy reifier source and negative assertion source before canonical merging.
Validate recognized nested fields once after ingestion and before ordinary axiom payload use, even when the parent target never matches.
Preserve the missing optional source and unused overloads.
After selecting the typed members and checking the physical list, require the existing structural minimum on disjoint class, disjoint property, disjoint union and different-individual list axioms.
Collapsed lists fail through the typed JavaScript error with observed 1.
The released singleton axioms and rewritten disjoint class with a generated note are distinct from this project validation contract.

Reuse intrinsic unsupported signatures through the inspected constructor prefix with its actual relative depth and list facts.
On a possible limit violation, use the normal ordered checks before deciding the first failure.
Do not cache contextual repetition, cycles, exclusivity or limit failures as intrinsic nonmatches.
For `owl:hasSelf`, check the unique matched detached restriction after exact identity and before standalone recovery.
Report its established warning only for accepted annotation recovery with warnings enabled.

**Paired disposition at `73350407`.**
Apply the existing distinct structural minimum to the actual selected class and property disjoint pairs, after translating both operands and before taking the payload or calling the factory.
Report observed 1 against the actual pairwise predicate for structurally equal operands.
Keep the selected order, distinct inputs and unrelated supplied-factory failures.
The released singleton property axioms and annotated class rewrite are explicit differences under this JavaScript validation contract.

Reconcile still-unpublished structural effects only within the equal operand admission.
Do not traverse already-published structural records to build correspondence or consume the separate rule and physical validation channels.
Within unordered structures, use the actual typed branch and child identity to match equivalent effects in encounter order.
Keep each independent non-nil recovery when the left and right effects occur in different children, even if they name the same terminator.
Retain the once-only shared-record behavior and require bounded work for repeated singleton reifiers with unchanged model, diagnostics and quota.

Make private detached signature and physical eligibility work cooperate with the existing execution turn at the point of observation, including ordered fallback and candidate loops.
A due cancellation must surface its exact reason before the matcher returns.
With no cancellation, retain the first list-length refusal and observed count.
Keep the inactive matcher synchronous.

Check the remaining list budget before expanding the next detached-chain cell.
Treat an over-budget detached candidate as ineligible and keep the normal limit on selected actual chains.
Keep walk-local progress separate from completed suffixes so an exhausted prefix cannot invalidate a shorter independent acquisition.
At cap 2 require bounded lookups across the 32-, 64- and 128-member detached copies with one axiom and five residuals.
The corresponding actual chains refuse with observed 3.

**Paired disposition at `d8efb7e5`.**
Retain the typed incompatible-members refusal when a second disjoint-properties owner uses the consumed object list in its data reading.
Both released providers refuse the shared object case.
A shared data head and independent object heads retain the declaration and both labelled variants, without replaying member effects or changing list ownership.

Run the private flat subclass candidate enumeration through the execution controller and keep the inactive reader synchronous.
Keep their common matching order, copied-target eligibility and ambiguity rules.
Apply the same host-turn checks while preparing wide bound matches and normalizing authored rows, retaining provider order and statement identity.
At the 16,384-candidate entry boundary require the scheduled abort to surface with its original reason before output.
Without cancellation, preserve the original axiom-limit refusal at 0.
For repeated expression matching, settle the immutable source, predicate and exact-signature bucket once as no eligible root, unique or ambiguous.
Retain unique evidence and check each copy's own eligibility, exclusivity and limits independently.
Release candidate references after a complete decision.
Use the 32-, 64- and 128-root controls to prove bounded aggregate work with the same model and residuals.

Reuse only proved native singleton admission facts within one reconstruction.
A repeated annotation variant and a suppressed bare base are separate facts.
Use immutable native operand identity for the body and exact normalized annotation identity for a variant.
Register representatives and removals only after settlement, and keep the structural fallback for other inputs.
Every accepted visit updates the last addition and addition count.
A duplicate variant can still remove its bare base after an intervening addition from another family.
A proved suppressed base cannot grant a second quota credit or replace current admission checks on unrelated staged values.
Retain the single-copy and repeated-admission controls, measure both total admission hashing and replacement hashing, and preserve the cap-1 survivor and no residual or diagnostic drift.

**Paired disposition at `d595c84a`.**
Use the same ordered authored-subject access for private flat, chain, nested signature and physical eligibility walks.
Prepare an uncached subject cooperatively at its actual read, after the applicable limit and completed-result checks.
Keep the inactive path synchronous and preserve the existing first-failure order and all per-copy exclusivity checks.
Require the exact scheduled abort at both 16,384-row read boundaries and the original axiom cap when uninterrupted.

Keep structural signatures separate from reusable physical eligibility regions.
Record a contiguous interval of physical traversal ordinals only for a fully checked fresh tree with no reused interior or repeated node.
A completed valid child can be reused even when its enclosing root later fails.
On reuse account for the entire region in the current root's coverage and reject overlap with an independently reached blank or region for that root only.
Preserve the relative limits, ordered checks and ordinary walk where no reusable region applies.
On the 32-, 64- and 128-member late-repeat cases require bounded aggregate work, one axiom and nine residuals.

Check cancellation immediately after constructing a supplied annotation and before another model callback, payload publication or replacement begins.
Accumulate surviving literal-reifier payloads in one incremental ordered structural collection.
Each reifier retains its own payload and replacement postcondition.
Materialize an array only when an actual handler drains the collection and clear unused resource payload without copying it.
Keep chronological effects, equality, annotation suppression and exact abort and callback order.

For `owl:sameAs` and `owl:differentFrom`, visit both actual individuals and pass both typed operands to eligible native source-preserving construction when they are equal.
Both released Java routes admit an annotated singleton for the measured asserted and reifier-only inputs, including annotation publication off.
Keep the actual axiom kind, source arity 2, the selected annotation payload and the one-survivor limit.
Unsupported supplied operations refuse an equal pair with the selected predicate and observed 1 before calling that operation.
Distinct pairs retain their supplied callbacks and ordinary failure behavior.
Keep the explicit `owl:AllDifferent` list minimum unchanged.
Include both singleton pair kinds in the private storage family's shared reconstruction check alongside existing equivalences and scoped rules.
Use the existing same-individual and different-individual self-triple mappings, verify annotated and bare Turtle and RDF/XML readback, and refuse a lossy projection before either sink opens.
Keep factory and receiver capabilities, public factory minima and inactive public behavior separate.

After successful native singleton construction, retain positive normalization evidence for the exact ordered immutable operand pair and operation.
Visit and validate both actual operands on every use and keep their effects independent.
Reuse the normalized representative and that visit's annotations with the original source arity and factory boundaries.
At admission distinguish a published bare base from an admitted annotation variant and an actual settled removal.
Let structural removal dominate identity-local presence and retain the structural fallback for unproved operands and foreign inputs.
Keep last-addition order, the addition count and quota checks for every visit.
Compare one and many copies for labelled identical operands, bare identical operands and labelled distinct but equal operands at widths 32, 64 and 128.
Count total physical coverage, pending payload, equality, normalization and admission work, and retain the exact cap-one survivor and residuals.

#### Resumption and structural closure for SLICE-137 (from `d595c84a`)

The fixed comparison base remains `c4e18c2c`.
The cumulative review through `fd1d46a5` is the anchor for the remaining SLICE-137 correction reviews.
Do not expand SLICE-137 scope into SLICE-138 manager code or refactor `#readerScope()` inside the `c4e18c2c` diff.

**Current working-tree audit for the 7 `d595c84a` cumulative review findings.**

| #   | Priority and area                                                | Observed defect at `d595c84a`                                                                                                                                                                                                                                                                                               | Current working-tree status and remaining gap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | P1 · Cooperative subject-prep bypass                             | Wide chain source and nested repeated-expression subject bypassed cooperative prep in `javaRdfSubjectView.js` (reproduced at 16,384 outgoing rows; timer scheduled at `subjectIndex` lost to `maxAxioms: 0`).                                                                                                               | Uncommitted edit adds `orderedOutgoing` in [`internal/mapping/javaRdfSubjectView.js`](../../internal/mapping/javaRdfSubjectView.js), but still leaves 5 synchronous `subjectIndex(subject)` backdoors (`outgoing`, `hasAuthoredLiteral`, `authoredAnnotationSources`, `constructorOccurrence`, `constructorOutgoing` at lines 88–165) that must be closed on the private view.                                                                                                                                                                                                                                                                                 |
| 2   | P1 · Post-`getOWLAnnotation` cancellation precedence             | Supplied `getOWLAnnotation` aborts while returning the final label in a `sameAs` reifier; the subsequent annotated-axiom factory throws and masks the original abort reason.                                                                                                                                                | Uncommitted edit adds one `this.#execution.check()` in [`internal/mapping/javaRdfTraversal.js`](../../internal/mapping/javaRdfTraversal.js) (~line 793), leaving the other ~45 direct `this.#df.*` call sites unprotected unless routed through one guarded factory facade.                                                                                                                                                                                                                                                                                                                                                                                    |
| 3   | P2 · `owl:sameAs` / `owl:differentFrom` self singletons          | Reifier-only and asserted self-relations leaked raw `RangeError`. Released OWLAPI 5.5.1 (`f760b3a4`, `TripleHandlers.java` `TPDifferentFromHandler` 1297–1310 and `TPSameAsHandler` 1927–1940) accepts both on explicit Turtle and automatic Rio (annotations on and off), returning 1 annotated singleton and 0 residuals. | Uncommitted edits across `javaRdfTraversal.js`, [`internal/storage/rdfStorage.js`](../../internal/storage/rdfStorage.js) (`isSingletonRdfRelation`), [`internal/storage/storerRegistry.js`](../../internal/storage/storerRegistry.js), and [`internal/mapping/javaRdf137Representation.test.js`](../../internal/mapping/javaRdf137Representation.test.js) implement native source-preserving admission, foreign-factory `OWLSyntaxError` (`predicate`, `observed: 1`), and pre-sink lossy-projection refusal (keeping `owl:AllDifferent` minimum unchanged). Verify all entry, format, annotation, and storage round-trip combinations.                        |
| 4   | P2 · Undrained literal-reifier payload rehashing                 | Rebuilding `StructuralSet` per reifier produced 527 / 2,079 / 8,255 insertions at widths 32 / 64 / 128 (1 axiom, 0 residuals).                                                                                                                                                                                              | Uncommitted edit in `javaRdfTraversal.js` changes `#pendingAnnotations` to an incremental `StructuralSet` materialized only in `#takeAnnotations()` and cleared without copying on unused resource payloads. Verify linear work counts across widths.                                                                                                                                                                                                                                                                                                                                                                                                          |
| 5   | P2 · Repeated blank lookups across shared unions                 | Asserted-root eligibility walk produced 1,293 / 4,621 / 17,421 blank `termId` calls at widths 32 / 64 / 128 (1 axiom, 9 residuals).                                                                                                                                                                                         | Uncommitted edit in [`internal/mapping/repeatedClassExpression.js`](../../internal/mapping/repeatedClassExpression.js) (plus `rdfToOwlTranslator.js` and untracked `internal/mapping/repeatedClassExpression.test.js`) adds a `Coverage` sparse segment tree and `createRepeatedClassExpressionEligibility`, but has an `O(N^2)` bypass at lines 339–352: it caches a node in `index.regions` only when `closing.skips === coverage.count` (zero cached children skipped). If a shared subtree `S` is cached first and `N` later roots share a wrapper chain `W_N -> ... -> W_1 -> S` failing late, none of `W_1...W_N` is cached, reproducing quadratic work. |
| 6   | P2 · Repeated unlabelled bare singleton admission hashing        | Repeating an unlabelled self-equivalence produced 1,024 / 4,096 / 16,384 complement visits at widths 32 / 64 / 128.                                                                                                                                                                                                         | Uncommitted edit in [`internal/mapping/javaRdfAxiomAdmission.js`](../../internal/mapping/javaRdfAxiomAdmission.js) and [`internal/mapping/javaRdfAxiomAdmission.test.js`](../../internal/mapping/javaRdfAxiomAdmission.test.js) tracks `publishedBare` separately from `removed` and `variants` (38 admission tests reported passing). Verify under the unified structural-hashing layer below.                                                                                                                                                                                                                                                                |
| 7   | P2 · Repeated labelled equivalences between distinct equal pairs | Distinct physical class operands with equal wide intersections produced 4,096 / 16,384 / 65,536 complement checks under `#equivalentAxiom` at widths 32 / 64 / 128 (1 survivor).                                                                                                                                            | Not yet implemented in the uncommitted working tree.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

`docs/provenance/rights-inventory.json` and `docs/provenance/provenance.json` have not yet been refreshed for the uncommitted edits, and the full combined suite has not yet been run on the working tree.

**Required structural fixes to close SLICE-137 in one clean checkpoint.**

1. **Guarded DataFactory facade in [`internal/mapping/javaRdfTraversal.js`](../../internal/mapping/javaRdfTraversal.js).**
   Wrap all `this.#df.*` operations used by `JavaRdfTraversal` behind a thin private document-local facade (roughly 30 lines, zero new dependencies) that invokes `this.#execution.check()` immediately before and after every factory call whenever a signal or timeout is active or `this.#df` is non-native.
   This closes all 46 direct factory call sites structurally so a post-abort factory exception can never mask the caller's abort reason.
2. **Single cooperative subject-preparation seam in [`internal/mapping/javaRdfSubjectView.js`](../../internal/mapping/javaRdfSubjectView.js).**
   Route every uncached subject lookup on the private Java view (`orderedOutgoing`, `outgoing`, `hasAuthoredLiteral`, `authoredAnnotationSources`, `constructorOccurrence`, `constructorOutgoing`) through one cooperative `ensurePrepared(subject)` seam.
   Return synchronously when already cached or when `runCooperativeSteps` completes within the 50 ms turn; return a `Promise` only when a host turn triggers.
   Confine synchronous `subjectIndex()` strictly to the inactive legacy path scheduled for removal in SLICE-139.
3. **Root-level native structural hash memoization plus document-scoped hash-consing.**
   In [`internal/collections/structuralHash.js`](../../internal/collections/structuralHash.js) (preserving the `collections-are-leaf-primitives` rule in [`.dependency-cruiser.json`](../../.dependency-cruiser.json)), keep `hashNative()` bit-identical to `hashKeyText()` so foreign-string and native-object lookups always land in the exact same bucket.
   Memoize the top-level `hashCapturedKey(key, processSalt, body)` result (matching the constant `processSalt` in [`internal/collections/structuralHashTable.js`](../../internal/collections/structuralHashTable.js)) in two `WeakMap`s (`nativeFullHashes`, `nativeBodyHashes`) gated on `isNativeStructuralValue(key)` (proven immutable and frozen via [`model/structural.js`](../../model/structural.js) and [`internal/collections/structuralProjection.js`](../../internal/collections/structuralProjection.js)).
   In [`internal/collections/structuralComparator.js`](../../internal/collections/structuralComparator.js) (`equalNative`), add an `O(1)` cached-hash inequality short-circuit when both native operands carry differing cached hashes.
   Inside `JavaRdfTraversal`, maintain a document-local `StructuralHashTable` interner (released in `finally` at the end of `interpret()`) mapping each newly constructed native `OWLClassExpression` or `OWLDataRange` to a canonical representative (or memoized canonical pair proof).
   When two distinct blank nodes translate to structurally equal wide expressions (Finding 7), still visit both operands and preserve their independent diagnostic effects, while `#equivalentAxiom`, `normalizeStructuralSet` (`model/structural.js`), `StructuralHashTable.#find`, and `JavaRdfAxiomAdmission` resolve equality and deduplication in `O(1)` across equivalence, disjointness, and singleton handlers.
4. **Graph-theoretic fix for [`internal/mapping/repeatedClassExpression.js`](../../internal/mapping/repeatedClassExpression.js).**
   Replace the brittle `closing.skips === coverage.count` caching condition with the directed-graph join-node invariant: a walk from root `r` visits a blank node twice if and only if either `r` lies on a cycle or the walk visits some join node (`x` with `in-degree_G(x) >= 2`) twice.
   Use `CompactRdfGraph`'s incoming-edge index so any verified blank-node subtree containing zero internal join nodes is provably isolated and needs no interval or coverage tracking after its first check.
   For subtrees reaching join nodes — including single-entry wrapper chains `W_k -> ... -> W_1 -> S` above an already-cached shared subtree `S` — path-compress unary and single-entry chains (`{ chainInterval, targetRegion, deltaDepth, deltaLength }`) so every wrapper resolves in `O(1)` instead of refusing to cache when `closing.skips !== coverage.count`.
   Preserve `isExclusive` checks for the copied target and exact first-failure limit ordering, and add wrapper-chain-above-shared-subtree tests to `internal/mapping/repeatedClassExpression.test.js`.
5. **Complete ADR 0019 handler audit table before signing.**
   Before committing the SLICE-137 checkpoint, verify all roughly 35 RDF handlers in `internal/mapping/javaRdfTraversal.js` in one pass against released OWLAPI 5.5.1 (`f760b3a4`) and unmodified JVM probes (explicit Turtle and automatic Rio, `loadAnnotationAxioms` true and false), covering:
   - collapsed `[x, x]` operands (native singleton versus foreign typed `OWLSyntaxError` versus `isSingletonRdfRelation` storage round-trip);
   - reification and redispatch parity (streaming versus ordinary handlers, overwritten slots, 2 or more distinct labels, `lastAddedAxiom` removal, authored versus canonical identity for `daml:`, `owl11:`, `rdf:subject`, and `owl:sourceIndividual`);
   - dual-role annotation-draining asymmetries (`TPEquivalentPropertyHandler`, `TPPropertyDisjointWithHandler`, `TypeFunctionalPropertyHandler`; see [the external design review](../designs/java-rdf-traversal/review-antigravity.md)).

#### SLICE-137 closure decisions after the structural audit

The [handler audit](../designs/java-rdf-traversal/handler-audit-137.md) records the released observations underlying the following private reader decisions.
The working-tree table above describes the starting point for this correction.

- Prepare each reached authored subject once before synchronous grammar projections.
  The private matcher, rule visitor, detached validation and aliased diagnostic evidence share the cooperative preparation boundary.
  Preserve the existing early live-only reads until authored evidence is final.
- Guard the actual factory receiver across literal conversion, typed reads, payload construction and final admission.
  An abort at a successful return takes precedence over any later factory call.
- Keep the normalized singleton for supported native equivalence and binary individual operations.
  Unsupported supplied operations refuse equal operands with the active RDF predicate and observed 1.
  Preserve the explicit list minima, including `owl:AllDifferent`.
- Use cached exact ordered operand pairs for native singleton construction and document-local structural identities for shared subclass results.
  Measure nested hashing and comparison work as well as root lookups.
  Retain physical join coverage through a cached child's single-entry wrappers, and preserve independent checks on each detached copy.
- Translate `owl:hasKey` at the eligible owner visit with actual list cells and the pending annotation payload.
  Prefer the observed object role, retain data members and use data for undeclared properties.
  The public Java model exposes an annotation-only member even when its renderer shows empty property lists.
  Refuse that unsupported JS representation with the predicate and member identity.
  A genuine empty key remains valid.
- Named `owl:oneOf` uses the ordinary named equivalent-class operation and individual list reader.
  The verified redispatch returns the bare equivalence and clears unused resource payload.

The [seeded differential](../../util/owlapi-reference/java-traversal-differential.mjs) uses seed 137551.
The frozen 192 observations contain 168 exact matches and 24 differences on six import inputs across two routes and two annotation settings.
Fresh JVM runs confirm all 24 differences.
The fixed private reader at `c4e18c2c`, predecessor `d595c84a` and candidate retain the same extra original import triple and its warning.
Use a separate SLICE-137 scope check requiring exact frozen inputs, complete matching model, closure and other fields, and the precise verified residual difference.
Keep those rows marked as differences in the raw comparison.

#### Cumulative correction at `16ca1386`

Only a pending internal promise suspends an expression read.
Arrays and synchronous compact row collections both provide complete provenance immediately.
Require completion before the inactive synchronous driver returns its result.
Share one completed incoming-edge observation between exact matching, copy exclusivity and join classification.
Count physical graph edges before grouping predicate and subject keys.
Yield during wide incoming reads and long distinct-member checks, preserving prior physical limits.

The released chain and key sharing one labelled head retain a previously translated inverse expression.
Use that completed expression at its actual depth when borrowing the head.
A fresh key still uses the callback IRI for the blank property position.
Record named key members for residual significance after admission and retain the triggering predicate on unsupported singleton operations.
The streaming key fixture now verifies the completed key, both object readings of q, the data range and the declaration.

Prove native operation support from the original registered factory, including exhausted facets and data Booleans.
Buffer ownership remains a separate transfer decision.
Use verified immutable full and stripped representatives for repeated subclass, equivalence and disjointness additions.
Check actual current membership for each possible removal credit.
For repeated physical regions, coalesce exact spans independent of visitation order and retain exact coverage across holes.
Measure reversed and gapped regions, both graph providers and all three repeated class operations alongside the earlier controls.

#### Shared-list validation and projections at `4e3db01c`

A completed list records its physical count, the first omitted literal and any provisional cell and tail dependencies.
Every subsequent use must validate its own type, depth and physical requirements before admission.
Legacy chains may omit literal members.
Modern chains keep the JS syntax refusal even when another consumer omitted the literal and the released reader accepts a shorter chain.
Only the selected live list event may be claimed during redispatch.
Distinct authored heads that normalize to the same term and late duplicate first or rest links retain their JS cardinality errors in both warning modes.

On successful admission resolve diagnostic property keys in member order and yield during long lists.
Wait for callback IRIs before reporting them.
Keep named key significance separate from disjoint-property category warnings.

Within one reconstruction reuse the normalized native operand pair, list projection and exact bare body for the applicable operation and owner.
Preserve ordered chain positions and repeated properties.
Apply the current payload and settlement on every visit, including a duplicate or an empty redispatch that leaves the last addition in place.
Only current membership permits quota credit.
Supplied operations retain their calls.
In the shared two-member chain work control, one successful borrowing check now covers subsequent uses with the same mode and limits.
At width 4,096 this reduces 8,190 member checks to two while retaining every superproperty visit.

#### Construction and admission boundary at `2f15b34f`

Use the same private admission operation for native class assertions, domains, ranges, list axioms and annotated values.
After construction and before charging, honor a due host turn and preserve the original abort reason.
Wait for the current admission before the next factory callback, removal or second reading.
Maintain the ordered payload during cooperative structural insertion and detach it in constant time.
Before translating a supplied Boolean arity error, recheck cancellation and confirm the actual retained operand set is a singleton.

Use the completed physical list's operation-specific projection for every supported list owner.
Check the current category and validated input before using a normalized bare body.
Apply the current owner's annotations and report its ordered diagnostic occurrences after admission.
Share the settled member classification across owners while preserving each actual conflict.

A repeated physical blank proves an invalid signature only for an open frame containing both visits.
Keep the checked prefix's length and depth facts, including the first repeat edge.
Use ordered validation when the available budget cannot cover the prefix.
Keep a separately reachable suffix eligible for its own check.

#### Probe completion and factory selection at `48b87c64`

Decide admission only after the actual membership probes, including pending and removed values and any current replacement credit.
Honor a due host turn before the first resulting refusal or publication and complete that admission before visiting another callback.
Check physical arity first.
After the final structural comparison honor a due turn even for a two-element pair, whose operands may each contain a large expression.
These checks preserve cancellation precedence across synchronous native work.

The completed typed-list record also supplies projections for anonymous individual and literal enumerations, data Booleans and listed datatype restrictions.
Scope the result to the operation, physical input and typed context, including the actual datatype for a restriction.
Keep current validation, claims, effects, filtered arity and supplied operations authoritative at every use.

When a direct translator was created without a factory, select the effective Java factory during private input preparation for that call.
Use it consistently for ownership, typed construction and transaction state.
Retain an explicitly supplied factory and each other mode's default behavior across repeated calls.

#### Typed identity and physical validation at `7fd84cb0`

Check the selected canonical list-head group's physical cardinality before deciding whether a reifier represents that exact live event.
An alias mismatch can deny a claim while leaving a real cardinality error that must precede payload construction and quota.
Keep independent live heads separate.

After both real operand visits use the attempt's exact typed structural identities for native pair normalization and owner-specific projections.
Preserve operand order and operation, the completed physical list, the translated class or superproperty and each visit's annotations and diagnostics.
Equal wrappers can share computation across distinct RDF owners.
Unequal typed values, anonymous scopes and recovered identifiers remain distinguishable.
Check for a due cancellation after a direct operand comparison, including when a supplied operation cannot represent a singleton.

#### Independent physical heads at `c86cd2da`

For class and individual list axioms, acquire and validate each physical list before sharing native normalization.
Use the operation, physical count and exact ordered vector of typed identities, including repeated positions.
Only a successful native construction can supply an unannotated body for a later equivalent vector.
Keep claims, local effects, annotations, supplied callbacks and current admission independent for each owner.

Use the same bounded distinctness count for list arity and supplied data-Boolean error classification.
After the decisive insertion observe any due turn before reporting either the unsupported singleton or the supplied error.
Keep the original caller's abort identity and the physical length checks.

#### Logical identity and retained source counts at `7e3e6d16`

The attempt-local typed walk computes logical identity from the OWL tuple.
Use it for structural distinctness, diagnostic correspondence, membership and removal credit.
Reusing a materialized value also requires identical source arity at every nested position, including the presence of the record, field, minimum and original count.
Keep this construction identity private and preserve each surviving label's own nested counts.

Validate independent physical heads before sharing native projections of class and individual sets, disjoint unions, Boolean lists, enumerations and datatype restrictions.
Check the ordered construction identities of the typed members, their physical count, operation and any typed owner or datatype.
Use logical identities during native class-list distinctness checks and retain the actual typed vector for the first successful factory normalization.
The supplied path keeps its structural checks and calls.

#### First normalization and settled membership at `d345886a`

After an annotation callback returns successfully, honor a due host turn before the next callback.
Check again after merging the current payload and immediately after redispatch, before a missing-addition refusal or settlement.
Keep synchronous factory exceptions and uninterrupted refusal details.

On the first eligible native set construction, preserve every typed position in a private working vector.
For each logically equal group use its last occurrence, preserving the native factory's retained source witness.
Keep the original members for physical checks and effects and pass the original operands to supplied operations.
Ordered chains retain every original position.

Use the full logical identity including annotations for stable membership queries and the stripped logical identity for removal.
Keep the construction representative separate for a real insertion.
Check actual staged, published and removed values on every admission and preserve the actual last addition even on a duplicate.

#### Private callback sequencing and evidence reuse at `6b31a704`

Keep the synchronous factory interface and the existing `#readerScope()` boundary.
Use the document execution controller at resumable handler and iterator boundaries to honor a due turn after a successful supplied call and before another dependent call.
Apply this to ordinary and rule annotations, including property creation, and to successive list members.
Preserve the receiver, argument order, exact errors, claims and admission order.
The later SLICE-139 cleanup still owns extraction of the reader scope.

Select modern reifier fields first, allowing the corresponding legacy RDF field only when that modern field is absent and the owner supports fallback.
Use the same selection and cardinality rules for live redispatch and the read-only SWRL exclusion check.
Keep the authored source and compare the normalized property and converted literal without claims in the exclusion check.

Use the current document's logical value identities for singleton effect matching.
Each pair retains independent occurrence paths, counts and diagnostic publication.
For detached chain matching retain validated runs and their next unexamined cell.
Each new start can use a known segment within its own remaining list budget.
Only a completed terminator supplies an exact suffix signature.
Preserve shorter valid acquisitions, cycle detection and the selected reader's original limit refusal.

#### Facet callbacks and native set construction at `fd1d46a5`

In the private facet decoder observe a due turn after literal construction and again after facet construction.
Apply the sequence to direct, listed and detached reads, retaining only completed values.
Empty object unions and intersections invoke the actual class constructor on each use because its override is independent of the Boolean operation.

Validate every physical list independently.
After a native ordered-vector miss, a set operation may reuse successful normalization for the exact same retained construction IDs, operation, typed owner and physical and retained lengths.
Select the last occurrence in each logical group before comparing the retained set, including nested source arity.
Preserve each visit's payload and effects.
Exclude ordered chains and unproved operations.
Measure fixed and permuted disjoint lists on both entries, including key preparation and native comparisons.

### SLICE-138 · Publish the right document through the real manager

Begin with the reduced seed 137551 control, a declared root importing a preloaded leaf beside a subclass assertion.
Resolve all 24 inherited import differences before activation.
Claim the exact accepted import at its authorized visit while preserving missing and declined imports, registration, reuse, cancellation and authorization.

**Trace** — REQ-129/133/134, AC-129/133/134, QA-129/133/134, DEC-144/145/147/150.
After 137, the manager maintainer runs the entire prepared path in an isolated test assembly.
E3, E10 and E11 must reach registration or the specified refusal.
No new public caller option.

**First trace.**
Pre-register root and leaf through the manager's ontology-ID factory.
Use the exact [E3 input](../designs/java-rdf-traversal/evidence.md#reification-header-and-typing-probes).
Record attempted IDs at preparation and reconstruction, staged registrations, conflicts and callback order.
The current occupied-ID failure is observed.
Its exact failing call requires this trace.
Use the isolated manager assembly for this checkpoint.
Repeat the same cases without overrides in 139.
The expected terminal result is anonymous with the datatype definition and two ontology annotations.
Neither existing registration changes.

| Point of effect      | Requirement and deciding observation                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preparation (CP2)    | One streaming discovery scan over the selected events. Discover effective declarations including annotated declaration timing, normalized imports and provisional headers. Do no deferred sweeps, full pending-order indexing or speculative logical construction. Do not lose a real early validation failure. Demonstrate any additional required premise before expanding the scan. |
| Identity preflight   | The RDF parser can call `setOntologyID` before imports. Return deferral when candidate filtering or a collision remains unresolved. A known annotation-property test alone misses E3. Preserve certain early failures and genuine final collisions.                                                                                                                                    |
| Import gap           | Pause and resume the existing reconstruction clock around dependency work. Resolve through the existing authorized manager only. Observe actual new loads versus reuse. Do not execute a second import to learn its allocation history.                                                                                                                                                |
| Reconstruction (CP3) | Use fresh stores. Pass an explicit private manager/direct distinction. Only direct translation seeds supplied `declarationEntities` before the first event. A manager can have no imports and no signature reader. Do not preseed its closure. Initialize the manager's signature reader once and activate admitted members at their own import events.                                |
| Header and ID        | Preserve original, version, document and imported identities separately. Apply eligible header attachments consistently to publication and filtering. Preserve existing labels before fallback, exclude structural predicates and retain the documented choices under Q4.                                                                                                              |
| Commit or discard    | Reuse the manager transaction and private build receiver. Set a certain ID early, preserve annotations and imports, admit the buffer or individual axioms, settle deferred candidates and publish context once. Reconstruction failure cannot initiate syntax fallback. Discard the failed document. Verify already completed Java imports survive.                                    |

**Preserve the two transactions' observable effects.**
The [syntax parser](../../internal/parsing/rdf/rdfSyntaxParser.js) submits imports during preparation.
The [manager](../../model/owlOntologyManager.js) constructs another `ParseTransaction` for reconstruction.
[Publication](../../internal/parsing/rdf/rdfDocumentPreparation.js) submits the completed import set there.
Each transaction deduplicates locally.
An already loaded external member can therefore require a fresh authority check without another acquisition.

A planning probe at `0ff5ee37` used an in-memory loader and two explicit Turtle documents.
Use the prefix `urn:demo:` and set each document IRI equal to its ontology IRI.
Create the Java-profile manager with an in-memory document loader and no network fallback.
Use `remoteImports: true`, `missingImportHandling: "throw"` and the default parsing mode.
The root declares its ontology and imports leaf once.
The leaf declares its ontology and class X.

| Loader behavior       | Required observable effects for this exact control                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Allow both checks     | Authorize leaf, load leaf, authorize leaf again. One root import declaration and two closure members.              |
| Deny the second check | Same call sequence. Return `SECURITY_POLICY_VIOLATION`. The root is absent and the loaded leaf remains registered. |

Preserve these outcomes on both source forms.
Record the resolved document, import event, actual load or reuse outcome and allocation interval for the attempt.
Use that information for signature timing only.
Traversal must never initiate acquisition, synthesize a permission grant or suppress the manager's reuse check.
Repeat with a cached leaf, a missing import, aliases, a diamond and cancellation during the recheck.
Derive each expected call sequence separately.
Use that two-check expectation only for the measured control.

**Remove redundant work at its producer.**
Today `#loadPublishedDocument` walks every imported member's axioms to collect closure declarations before CP3.
Ignoring that argument downstream still incurs the scan and risks exposing future declarations.
For the selected manager path bypass that collection once its consumers use the admitted signature reader.
Keep unrelated callers and direct supplied declarations intact.
Bind the signature reader once per attempt, with a fresh visited set seeded by the root.
Compare a premanaged leaf with many axioms but a small signature, then a diamond reaching it twice.
Count closure declaration enumerations and accepted signature visits independently of manager authorization.
Require zero eager all-axiom scans for Java reconstruction seeding and no replay per importing edge.
Recheck that a changed import on a later load cannot reuse the previous attempt's memberships.

**Header decision test.**
Under Q4 keep the JS explicit-header selector and `RDF_MULTIPLE_ONTOLOGY_HEADERS` fields.
Preserve secondary-header assertions on their own subjects.
Keep all IRI imports in scope.
Include both ends of each relevant import in the Java candidate filter, including the importing subject.
A sole named candidate can be selected directly.
With multiple candidates, filter a copy by actual eligible ontology annotation values.
Prefer the first ontology IRI if it survives, otherwise observe the copy's first remaining entry.
Empty means anonymous.
Apply the documented [JS collision policy](../compatibility/behavior-profiles.md#failure-metadata-and-query-contracts) separately.
Test the occupied original with several survivors and the all-occupied case.
Test a mixed graph by adding an IRI import on a secondary explicit header to the embedded-base case.
Keep the selected explicit identity, its version, label and diagnostic under DEC-147.
Require discovery of the secondary import without transferring its header's label to the selected ontology.
For E3 the extra candidate comes from an import, so the import-derived filter still applies.
Do not reopen the explicit-header choice merely because the JVM pools labels.
Escalate only a demonstrated conflict outside these decided cases.
Never import the later upstream exemption.
Preserve Brick, omitted header, secondary literal import and selected malformed import controls.

**Cycle and allocation experiment.**
Reproduce the [two-file comparison](../designs/java-rdf-traversal/evidence.md#manager-entry-and-cycles).
Use reciprocal imports, matching document and ontology IRIs, then distinct IRIs and aliases.
Declare object q in A immediately before and after the import.
B asserts functional q.
With either declaration placement, B had no local axioms after `loadOntology(IRI)`.
It contained functional object q after `loadOntologyFromOntologyDocument(IRI)`.
A missing backing file changed the result for a string source.
Treat these as separate observations.
Establish the corresponding supported JS entry before selecting a target.
Do not add a new public overload or presume a visible prefix.

Track node creation events across recursive loads, including allocations before first use.
Vary generated list cells in the leaf, a previously managed import, a diamond and a back edge.
Account only for allocations actually made on the observed route.
Keep the root visited and each contribution scoped.
A load-local counter or recorded offsets are private.
Public blank-node identities never cross documents.
If partial visibility is proven necessary use the smallest private read-only signature view.
If the signature or allocation history is unavailable, keep the affected claim open.
Continue ordinary noncyclic comparisons.

**Ownership at interruption.**
The existing owned graph cleanup after reconstruction does not cover every earlier exit.
Assign a single owner from syntax admission until preparation hands over the selected view.
Keep disposal reachable across import suspension, including an import failure before reconstruction starts.
Test a parse failure after projection, an abort while suspended and a deferred-ID rejection after construction.
Release owned evidence once on each path.
Preserve the caller's dataset and any other live projected view.
Keep the same primary failure and do not replay publication to recover lost cleanup state.

#### Concrete execution sequence for SLICE-138

1. **Run two upfront probes before editing production code.**
   - Pin the exact E3 pre-registered `:root`/`:leaf` failure call against released `f760b3a4` `OWLRDFConsumer.chooseAndSetOntologyIRI` (explicitly excluding the contaminated `b61ebe2da` `ontologySubImportIRIs` build).
   - Run the cyclic import (`A <-> B`) and `NodeID.COUNTER` offset experiment on Eclipse Temurin `25.0.5.1+2-LTS` comparing `loadOntology(IRI)` versus `loadOntologyFromOntologyDocument(IRI)`.
2. **Implement all five cohesive SLICE-138 seams together in one pass.**
   - Replace full discovery work with a Phase-1-only Java CP2 discovery scan in [`internal/mapping/rdfToOwlTranslator.js`](../../internal/mapping/rdfToOwlTranslator.js) (`prepare()`), skipping Phases 2–8, pending order indexing, and speculative logical construction.
   - Widen `deferOntologyIdentity` whenever `ontologyIRIs.size > 1` (for example, whenever any import exists) or unresolved header candidate filtering or collision remains.
   - Pass an explicit `caller: "manager" | "direct"` distinction so 0-import manager loads never preseed `declarationEntities`, and bypass the eager all-axiom closure declaration walk in [`model/owlOntologyManager.js`](../../model/owlOntologyManager.js) (`#loadPublishedDocument`) whenever Java traversal and `#javaImportSignature` are active.
   - Implement `javaRdfOntologyIdCandidates()` in [`internal/mapping/javaRdfTraversal.js`](../../internal/mapping/javaRdfTraversal.js) (currently a stub returning `undefined`) following released `f760b3a4` filtering while preserving JS explicit-header, Q4, and DEC-147 rules.
   - Assign a single disposal owner from syntax admission through preparation handover across import suspension, import failure, abort, and deferred-ID collision while preserving the exact two-transaction authorization sequence (`Authorize leaf -> load leaf -> authorize leaf again`).
3. **Verify before signing.**
   Exercise `fc.asyncModelRun` load, abort, collision, retry, and disposal lifecycle histories.
   Verify zero eager all-axiom closure scans on wide premanaged leaves and diamonds, and verify cancellation during the second import recheck.
   Run all four [shift-left pre-review verification gates](#mandatory-shift-left-pre-review-verification-gates) and the [pre-signing sibling-sweep](#pre-signing-sibling-sweep-checklist), then sign one checkpoint and run one cumulative GPT-6.3 Astra Max review from SLICE-137's final SHA.

**Exit.**
Check direct, prepared, reused and failed loads through the real manager.
Verify metadata lifetime, prior registrations, callback order and no new retrieval.
Exercise collision refusal, failure followed by retry and disposal even if reconstruction never starts.
Keep annotation collection, import authorization, cancellation and document lifetime under their owners.

#### SLICE-138 observations and decisions from `3dd38346`

The original seed 137551 run retained an extra import and warning in 24 of 192 rows.
The reduced root, preloaded leaf and subclass pinpointed the missing consumption independently of identity selection.
Keep the original results intact and compare all 192 against the same released batch, with no exception for an import.
The E3 trace on the same baseline showed that CP2 already deferred the occupied root.
CP3 supplied no candidate decision, so publication tried the original ID before adding the completed payload.
Distinguish a completed filter with zero survivors from an absent decision.
The former publishes the anonymous result with both annotations and the datatype definition.

The compatible manager now uses one discovery scan and a fresh consuming reader.
The declaration-only discovery failure for `restriction-object-role` recorded in SLICE-136 is superseded.
Both released providers with both annotation settings produced the object existential without a declaration or residual.
Keep the anonymous role local to the consuming visit.
The [lifecycle controls](../../internal/mapping/javaRdfManagerLifecycle.test.js) check the two transactions, prior-field declarations, zero eager closure enumeration, scheduled signature activation, interruption and retry.
An authorized import that loads a new dependency still requires the separate publication check.
Neither that check nor traversal initiates another retrieval to obtain allocation evidence.

The [header controls](../../internal/mapping/javaRdfManagerHeaders.test.js) separate direct selection from registration.
If the preferred original survives, check that definite ID even if alternatives exist.
When the original is removed, zero or one survivor determines the result.
For several survivors direct reconstruction follows the copied candidate order.
The JS manager rejects a wholly conflicting set after evaluating the staged model.
Otherwise it retains the free original versioned ID or stays anonymous if the original is occupied.
On the reduced five-import Brick case with empty equal models, Java replaces the quantitykind registration and retains five closure members.
JS preserves all five registrations and the root, giving six members.
With a distinct root declaration the conflict remains a refusal.
This decision does not change manual alias replacement or Q4.

The [cycle controls](../../internal/mapping/javaRdfManagerCycles.test.js) bind evidence to actual acquisitions.
Both declaration placements left B's functional type pending on the released A,B route.
The document and backed-string A,B,A route completed the inner A and gave B functional object q.
The released missing-file controls failed.
JS reuses the active resolved document, exposes no unfinished declaration summary and never invents a second read.
Mapped aliases follow the document actually resolved.
These are separate route histories.

Count only observed Java-compatible allocations.
Snapshot a manager's committed count before each root fetch and advance that attempt at the relevant import events.
Publish each successful document's own contribution once, excluding child intervals.
Concurrent roots use their separate starts and add their successful deltas.
Failure contributes no root delta and keeps the deltas of completed dependencies.
This is JS isolation, with no claim about concurrent JVM interleaving or JVM counter state after failure.
Direct loads and fresh managers start independently.
A preloaded six-cell XML member advances the next start by six and adds zero at reuse.
XML root cells before and after the import cost five, plus the actual new subtree on a fresh acquisition.
The observed Rio Turtle root contributes no native parser cells.
Check both ordering-sensitive disjointness and generated callback IRIs while keeping RDF blank identity document-local.

#### SLICE-138 correction at `4abb0424`

Keep three separate records for preparation, the signature available at each import, and the manager's current resolution.

- A dependency failure escapes its enclosing attempt unchanged after disposal and cancellation checks.
  Never offer a failed child reconstruction to the importing document's next parser.
  A local mismatch still belongs to the local syntax selector.
- Count distinct effective named declaration families in discovery.
  Refuse a certain excess before resolving any import without precharging reconstruction.
  Validate the explicit header's version even if an earlier import established the preferred identity.
  This stricter JS check applies to resource values.
  Eligible literal `rdf:type` and `owl:versionIRI` annotations keep their nested payloads and depth checks independently of structural resource uses.
- A successful import captures references to newly visible completed member snapshots at that event.
  Enumerate those signatures during reconstruction.
  A diagnostic miss has no target to activate, even when the public closure or a later authorization can resolve an alias.
- Track a pending edge by the actual active registration across manager sessions.
  Only update a still-current binding.
  Withdrawal keeps the resolved document key needed for a later successful retry, with no permission or failed ontology attached.
  Check both closure directions after overlapping publication, retry and superseding alias resolution.
- At each import include the preceding anonymous individual provider uses and remapped owners as well as native parser allocations.
  Repeated uses of the same anonymous individual advance the prefix once.
  Count the actual child interval once and settle the parent's own delta after reconstruction.
  The [offset controls](../../internal/mapping/javaRdfManagerOffsets.test.js) check both observable callback names and later document starts.
  An automatically selected RDF4J provider's variable labels are not exact native identifiers.

#### SLICE-138 lifetime corrections at `8f53168f`

Track the pending registration as soon as the manager indexes a Java RDF document.
An incoming edge can precede syntax completion.
During withdrawal a retained alias remains bound to its resolved document, even while the document is absent.
The next actual retry is subject to the same authorization and recheck as an unmapped import.
Preserve normal precedence for an authorized newer resolution.

Separate reaching a member from adding its signature.
At each authorized edge a common member can expose a newly completed descendant.
Record only new signature contributions and keep earlier choices unchanged.
Unfinished documents remain barriers.

Use the effective receiver at each event in both passes.
After a named XML rule, later declarations and headers on its redirected owner do not supply named entities or a named ontology.
Keep earlier declarations and the separate Turtle routing rules.
Count physical version values before vocabulary conversion.
One DAML class spelling or its exact repeat selects the converted OWL class.
JS refuses two distinct authored spellings even where the released reader merges them.

The legacy negative data assertion requests its individual at the marker using the prior source fields.
Account for that first use before a later import.
Continue tracking distinct individuals during deferred construction and add only new uses to the completed document count.
The existing import positions remain fixed.
The [offset tests](../../internal/mapping/javaRdfManagerOffsets.test.js) check the immediate callback and the next load independently.

#### SLICE-138 registration and callback corrections at `5143594e`

An active binding follows the registered object across an early identity change.
After asynchronous authorization, admit only the same authorized objects still registered and reachable through completed documents.
Stage the new signature references and restart that local selection if the index or binding revision changes while yielding.
Keep an authorized member that finishes successfully before admission.
Never admit its failed snapshot or transfer authority to its replacement.

At the legacy negative assertion marker, count prior eligible blank annotation values and the selected source through the same first-use account.
Where a prior import can affect classification, decide the outstanding prefix from already admitted signature indexes before the next child load.
A later property declaration cannot change that earlier use.
Keep the following document's count independent of whether the blank appeared in a source field, a payload or both.

An ordinary blank type declaration establishes local evidence.
Supported `owl:declaredAs` on a blank instead constructs a named declaration.
Include those guaranteed bodies in the preflight minimum without constructing axioms.
The native labels `_:C` and `_:genidC` produce one callback name.
Keep that deterministic JS collision distinct from the two provider-generated Rio names.
Count different entity kinds separately and preserve distinct generated positions without predicting unknown child offsets.

#### SLICE-138 admission evidence at `f0120cd3`

Keep the result of each actual import operation with its request.
For reuse, keep the identities covered by the manager's checks.
For a fresh document, follow its own completed dependency results.
A missing grant supplies no signature.
Intersect those facts with current bindings and registrations before admitting a contribution.
The loader and manual import changes use the same binding installation after their respective successful operations.
Manual changes confer no loader authorization.

Resolve allocation evidence in source order between import events.
The manager supplies a keyed view of previously admitted entity kinds.
The mapping layer decides which roles transfer at each subproperty link and when a legacy marker consumes a blank annotation value.
Select the structural source, property and target first.
Keep unrelated occurrences separate from the selected operands, skipped slots and streamed versions.
An unchanged blocked predicate waits for a relevant role change instead of revisiting all its values at every marker.
Measure retained operations and actual visits independently in the [work controls](../../internal/mapping/javaRdfManagerWork.test.js).

#### SLICE-138 measured corrections after `20419ec6`

The ordinary review at `20419ec6` ended without a verdict.
Keep that run incomplete.
The owner authorized work on two observations from its transcript, independently checked against the signed reader and the released Java provider.

The [work controls](../../internal/mapping/javaRdfManagerWork.test.js) pair growing sets of blocked properties and imports.
An import boundary alone cannot wake a blocked predicate.
Index newly admitted named signature facts once when needed and wake waiting owners only when annotation evidence arrives.
Keep separate activation of the admitted signatures during reconstruction.
Measure visits, retained state and actual wakeups, including a late annotation declaration and unrelated nonempty signatures.
The original manager also copied the growing import declaration set during ordinary publication at `3dd38346`.
Retain the unfiltered costs and track that separate publication cost for follow-up.
The prefix measurements establish no linear bound for the whole load.

The [allocation controls](../../internal/mapping/javaRdfManagerOffsets.test.js) compare inline, imported and subsequent declaration callbacks.
Keep blank inverse properties distinct from named resources and apply type precedence at the equivalent-class visit before the existential.
An ordinary literal can nominate a predicate whose resource is held in a slot.
Drain the current slot in that case, and leave an unexposed slot alone.
The resource `owl:declaredAs` callback completes even when it emits no declaration.
Across the paired native observations the corrected child suffix is `2147483648` for the inverse, datatype and completed callback cases, and `2147483649` for the exposed slot.

#### SLICE-138 corrections after `a883f97f`

During an acquisition, track changes to the requested import's explicit binding.
Registering another document under the raw import IRI does not supersede a mapped load.
Keep the discovery result and the publication recheck separate.
A recheck can refuse or narrow the eligible signature but cannot turn a discovery miss into a successful edge.
The [lifecycle controls](../../internal/mapping/javaRdfManagerLifecycle.test.js) check both authorization sequences, current closures and the class evidence available to the importer.

Pause the same translation clock around publication's import submission.
Charge the preceding identity and annotation work and check cancellation before transferring axioms.
Each dependency still has its own deadline.
The [timing controls](../../internal/mapping/javaRdfManagerCycles.test.js) separate two in-budget waits from one overdue authorization and an exhausted translation budget.

Share class and datatype role transitions at each resource visit.
The blank and named datatype complement controls require a child callback suffix of `2147483648` followed by the root's `2147483649`.
Keep the named residual, literal overload and class-first intersection decision independent.

#### SLICE-138 corrections after `4c26ae9e`

A recursive request for an import that is still loading follows the selected document while the same binding version remains current.
The selection grants no access.
Check the actual registered member for each request and keep unfinished signatures out of reconstruction.
If the selected registration is withdrawn during a successful check, retain its document key for retry only while that edge has no newer binding.
The [lifecycle controls](../../internal/mapping/javaRdfManagerLifecycle.test.js) compare mapped recursion with and without a preloaded raw alias and test withdrawal on both sides of suspension.

The previous shared intersection rule reversed ordinary inference and let a datatype owner outrank a class list.
Keep the two [rule-input regressions](../../internal/mapping/javaRdfRuleInputs.test.js) in the pre-signing roster.
Check class membership on the subject and then the object before checking datatype membership in the same order.
Keep ordinary inference unchanged.
In both passes record the class roles supplied by subclass and disjointness links and by ordinary type assertions independently of immediate emission.
The [offset controls](../../internal/mapping/javaRdfManagerOffsets.test.js) compare these events before and after the link with their absent and explicit declaration controls.

#### SLICE-138 corrections after `28eebf63`

A recursive lookup can reuse a mapped document before its outer request completes.
Once the lookup succeeds, keep its alias with the actual registration even when no new acquisition was needed.
If publication later fails the completed dependent keeps only the resolved document key for the next retry.

Preflight counts only declarations supported by certain fields.
The ordered prefix observes the first live annotated source, property and target before insertion.
A legacy marker can consume a companion value and prevent a later declaration.
Keep earlier valid triggers, separate owners and actual reinsertions independent.
Resolve uncertain annotation eligibility from prior admitted signatures at the relevant visit.

At a universal restriction, an eligible object-only property and a named or previously translated filler establish class evidence immediately.
General class membership alone cannot stand in for translation of a blank.
The [timing controls](../../internal/mapping/javaRdfManagerOffsets.test.js) compare prior and late declarations and imports with the child and root callback results.
Use the converted reference object for both custom and built-in ontology properties.
Keep Q4 label ownership and diagnostic fields separate from the released Java label pooling.

#### SLICE-138 corrections after `8a1c3a7a`

In the private Java-compatible manager, the document load owns the resolved document key across parser attempts.
Each parser gets a new unfinished registration.
Only current incoming aliases may reconnect after a local mismatch.
Do not use a partial signature or traverse through an unfinished member, including one parsed by Functional Syntax.
An error escaping a dependency retains its identity through enclosing imports.
Local syntax mismatches still permit ordinary parser selection.
The [lifecycle controls](../../internal/mapping/javaRdfManagerLifecycle.test.js) check both behaviors.
Validate the version fields of a sole explicit header even if a self-reference excludes it from identity selection.

An eligible universal can trigger a read of an earlier existential on the same owner.
Share the ordered class constructor choice between discovery and the consuming reader.
Discovery follows the selected object children only to identify first individual uses in resource values and enumerations.
Use prior physical list cells, current slots and completed selections, without model construction or speculative errors.
Reconstruction owns validation, diagnostics, actual claims and final allocation totals.
The [work controls](../../internal/mapping/javaRdfManagerWork.test.js) count each parent, shared child and physical cell across two imports and check zero factory calls during the projection.

#### SLICE-138 corrections after `cdf2e93e`

An unfinished manager registration blocks signature lookup through that vertex in every producer mode.
Only the selected consumer uses the ordered Java reader.
A fresh dependency follows its recorded edges, with its active ancestors as cycle boundaries.
A reused branch checks the members covered by its own grant under the current enclosing rechecks.
Two grants that reach a common document can expose different descendants.
Deduplicate signature contributions independently of those traversals.
Keep the [mixed-mode, cycle and branch-order cases](../../internal/mapping/javaRdfManagerLifecycle.test.js) separate from the public closure policy.

On a fresh chain, later ancestors add new rechecks outside the same immutable receipt path.
Reuse only successful membership checks for the same receipt and member.
Revalidate current resolution, reachability and publication every time.
Measure frames, checks, proof writes and copies against the [quadratic receipt count](../../internal/mapping/javaRdfManagerWork.test.js) at depths 16, 32, 64 and 128.
The loader still performs every required authorization.

An actually selected blank object property acquires its role during eager translation without spending an individual ID.
Commit projected uses only after the selected walk completes.
Resolve custom ontology-property references against the receiver that saw each resource event.
Before and after XML rule redirection the same authored statement can reach different receivers.
Use the released provider to verify receiver identity and Q4 to verify JS header selection and label placement.

#### SLICE-138 corrections after `55399709`

Keep the document selected by a concurrent import separate from its authorization.
A second request that uses that selection and passes its own check binds the same registered document even if the first request fails.
Revalidate the selected document, object and binding version before installing the alias.
Ordinary retained lookups still need their current target.
Track every provisional registration through publication or withdrawal, including strict and preserve producers.
The [requesting reader](../../internal/mapping/javaRdfManagerLifecycle.test.js) determines whether to follow an alias through a change of ontology ID.
No unfinished registration contributes a signature.

Feed the synthetic true `hasSelf` operand into the ordinary pending literal lane at the legacy self marker.
After structural selection the negative assertion handler drains both lanes of each eligible ordinary predicate.
A resource slot alone cannot nominate its predicate.
Preserve [first use and reinsertion order](../../internal/mapping/javaRdfManagerOffsets.test.js) without counting a synthetic insertion as a source statement.

For deprecated classes and properties the [TriG reader](../../internal/mapping/javaRdfManagerHeaders.test.js) requests an anonymous individual when there is no callback IRI, even with annotation publication disabled.
Account for that first use before the next import.
The pinned JVM TriG provider supplies a generated IRI and spends no such individual ID.
Record this route difference separately from native Turtle, where both readers use an IRI.

#### SLICE-138 corrections after `a931d784`

An ordered reader can find a provisional object by the exact ID an earlier strict reader retained.
Capture that match before authorization and follow the same registration through a rename during the check.
Only a successful check and a still-current binding allow adoption.
Keep ordinary completed lookups, withdrawal and supersession rules intact.

Discovery applies the registered factory's typed literal policy before testing a cardinality in an eager restriction.
The language overload keeps its lexical form.
For example, the Boolean spelling `"1"` becomes `true` and leaves the competing value pending, whereas integer one admits the qualified minimum.
Keep the original term for claims and leave all factory calls to their existing visits.

### SLICE-139 · Activate one complete reader

**Trace** — REQ-129 through REQ-135 with matching AC and QA numbers, DEC-144 through DEC-151.
Integrate only after all consumer paths have an agreed target and passed the isolated comparisons.
Resolve all material evidence gaps and any new compatibility conflicts before activation.

**Pre-activation observation verified on `c59b7c1f`.**
The signed inactive test blob `bfbd925f188975af90aff5957390d29192d5be5f` passed all 24 executions in shard 3.
The qualification receipt `qualification-c59b7c1f.json` and the verified review receipt `carry-c59b7c1f.json` bind the result to that tip.
The active suite uses public selection without a gate override.

The [supplied factory minimum test](../../internal/mapping/javaRdfRestrictions.test.js) covers both visit orders and detached-only validation at the maximum Java integer and one above it.
Require all six rows on the signed candidate, each through both readers and input forms.
Check the supplied factory's actual arguments, original error identity and the successful models and residuals.
Keep the historical SLICE-136 observation unverified on its own commit.
Activation still requires signed verification, a clean review and the remaining switch checks.

**Switch evidence and decisions.**

The inactive public reader matched 224 of 908 released outcomes.
The isolated rehearsal and the active working reader matched all 908, including the 224 retained results.
Twelve occupied-ID cases have no shared direct comparison.
Each route has 908 requests.
The manager enters discovery once per request, stops 12 collisions there and enters reconstruction 896 times.
The 24 E6 refusals transfer nothing.
The remaining 872 attempts each transfer once.
All 908 direct requests skip discovery.
Keep the unmodified public observations separate from the instrumented counts.

- The manager's default property repair explains the difference between the released raw handlers and the published model.
  Compare with the [local normalization controls](../../internal/mapping/javaRdfPunning.test.js).
  Apply the same rule to the direct compatible reader after actual settlement.
  Require a unique local surviving declaration and a supported range or literal assertion.
  Preserve the original when imported property identity is uncertain.
  Keep annotations, surviving subproperty axioms and the diagnostics at their original visits.
- Named subclass redispatch requires both class roles.
  Keep the independent checked blank-expression matches and the negative detached match with unrelated constructors.
  All six ordinary residuals remain observable on that nonmatch.
  The explicit JS empty intersection normalization can admit a singleton with a real label where the JVM refuses an empty operand set.
- An ordinary data property range using the direct facet encoding can have zero facets.
  A label remains independent.
  The native value retains the established pre-sink writer refusal.
  Keep scoped minimum checks, supplied operations and explicit list validation separate.
- The [storage rehearsal](../../internal/mapping/owlToRdfTranslator.swrlRoundTrip.test.js) recovered the complete annotated rule when only its superproperty was declared logical, locally or through imports.
  Require both serializers and reloads for these successes, and keep the other conflicts as pre-sink refusals.
  The declared singleton of Thing round-trips with its annotation in both formats.
  Keep the separate unanchored loss controls.

**Architectural simplification milestone.**
After switching `javaTraversalEnabled()` on, delete all superseded legacy Java interpretation code from [`internal/mapping/rdfToOwlTranslator.js`](../../internal/mapping/rdfToOwlTranslator.js) (`#resolveJavaRdfTypeRoles`, `#replayJavaTypeLinks`, `#replayJavaRangeEvidence`, `#trackJavaResource`, `#javaChainPrecedes`, Java-only `sourceQuads` paths, property snapshots, and reifier heuristics).
Simplify `#readerScope()` (currently roughly 480 lines of coupling) wherever dead dual-mode branches disappear.
Update [`docs/compatibility/rdf-parser-metadata.md`](../compatibility/rdf-parser-metadata.md), [`docs/compatibility/behavior-profiles.md`](../compatibility/behavior-profiles.md), [`docs/provenance/provenance.json`](../provenance/provenance.json), [`docs/provenance/rights-inventory.json`](../provenance/rights-inventory.json), and [`governance.test.js`](../../governance.test.js), and verify `npm run verify:architecture` against [`.dependency-cruiser.json`](../../.dependency-cruiser.json).

**Switch rehearsal.**
Before signing, run the matched input set against the last inactive checkout and the activated reader.
Keep the same factory, parser, byte source, configuration and registered imports.
Require the inactive public path to retain the predecessor observations.
Require the active path to improve the known failures and preserve the previously matching outputs.
Verify a single discovery, a single reconstruction and at most one final receiver handoff per prepared document.
A direct translation must never run discovery.
A failed attempt must never route through the old reader to recover an answer.
If the two paths agree only because neither visits the new module, block activation.

- Switch Java adapter sequencing, event capture, discovery and both reconstruction routes together.
  Remove parallel eligibility and order predictions when the final consumer moves.
  Account for all callers of `sourceQuads`, `#replayJavaTypeLinks`, `#replayJavaRangeEvidence`, `#resolveJavaRdfTypeRoles`, `#trackJavaResource`, `#javaChainPrecedes`, property snapshots and reifier heuristics.
  Retain the parts serving other modes or independent contracts.
  Do not leave a second selectable Java implementation.
- Check that SWRL, classes, inverses, keys, assertions, annotations and lists still invoke their typed owners.
  Verify the effective registry and handler order.
  A repeated statement can have an effect without a new row.
  A declined handler can have an effect without a new axiom.
  A cached result does not justify a new role.
- Verify frozen metadata and unparsed triples via the returned format and manager lookup.
  Normalize eligible aliases for the predicate and resource object in residuals.
  Keep original selected terms and applicable first location for optional diagnostics.
  Do not invent a position for an ambiguous merge.
  Retain literal lexical forms, language, datatype and scope.
  Check `collectWarnings: false`, suppressed annotation axioms and version filtering separately.
- Update the [metadata documentation](../compatibility/rdf-parser-metadata.md) to state Java's pre-projection source count, constant one-header result and empty guesses.
  Keep normative selected unique counts and actual header state unchanged.
  Record the approved exceptions and caller effects in the [behavior profiles](../compatibility/behavior-profiles.md) and current ledger.
  Preserve the existing release identifier unless an actual new contract is separately approved.
- Include current provenance and package checks in every change that affects their inputs.
  Reconcile new files against the relevant exact phase inventory rather than widening an allowlist.
  Retire only proved-dead test helpers.
  Keep public regressions, original observations and failing neighbors.

**Exit.**
The active path alone must produce the private candidate's results.
Require no production test hooks, added manager callbacks, unqualified ordering paths or other profile changes.
A failure at this stage holds promotion.
Return to the smallest inconsistent operation with the last passing signed checkpoint available.

#### SLICE-139 storage correction after `c66ac27e`

The initial switch passed all 908 released controls and exposed three stale utility expectations.
Keep E3 anonymous, test the successful datatype IRI subclass and use the actual E6 labelled refusal for statement and cause checks.
Use the unlabelled success to demonstrate a deliberately incorrect manager target independently of a direct binding error.

The first signed review found that a mapped graph could preserve a rule while serialized RDF/XML lost its label.
Check the actual format output for every rule and affected singleton in one reconstruction.
Keep the mapped literal projection for expected values.
Capture the owning manager's completed document edges and snapshots synchronously, including aliases.
Activate each signature once at its actual import, without new acquisition or live reads after capture.
Compare the complete projected families under one anonymous mapping before touching a target.
Publish the checked text or replay the same immutable fragment inputs for a stream.

The [paired writer controls](../../internal/mapping/owlToRdfTranslator.swrlRoundTrip.test.js) retain the Turtle label before a later object property declaration and reject the reordered RDF/XML representation.
An imported use without a declaration can prevent label recovery in either syntax.
An imported datatype can instead establish a valid unannotated rule predicate.
Keep the [snapshot and diamond controls](../../internal/storage/rdfStorageSwrlLookup.test.js) separate from the manager's later live state.

#### SLICE-139 storage correction after `78398a83`

Keep the authored closure and the effective root import keys separate.
Only the root is serialized.
Check the emitted key against the owner's loaded index, retaining the actual child edges of each captured member.
A missing retained ID cannot trigger a mapper during save.
Refuse competing collapsed imports or a redirected target outside the captured set before either sink opens.
When the effective member is independently captured, follow only that path at that event.
A successful check cannot guarantee future availability of an absent dependency.

Use the [actual writer literal terms](../../internal/storage/javaRdfRuleStorage.test.js) for both rules and singleton relations.
Verify nested operands as well as annotations, retaining source arity and rejecting collisions within a set or across projected axioms.
No case folding changes structural equality outside this projection.

#### SLICE-139 storage correction after `5c63cfa8`

For rules and singleton relations, capture the effective root import keys independently of the available signature snapshots.
Check both directions of set membership against discovery of the actual output before reconstruction.
An annotation can generate a new import, including through a predicate alias.
Reject that change before either sink opens, even if the new dependency is absent.
Repeating an existing effective import does not add a dependency.
Keep ordinary saves outside the projection unchanged.

#### SLICE-139 storage correction after `b9535df3`

Simulate the effect of an earlier serialized root import on the same key in a later captured path.
Apply only the current event's binding and keep already admitted signature facts.
The [version-key controls](../../internal/storage/rdfStorageSwrlLookup.test.js) distinguish two output orders with the same final closure and different rule operands.
Keep this state private to one verification.

Collect preflight text without retaining a publishable XML failure prefix.
Keep the original writer error and ordinary unprojected Java append behavior.
Check both target forms and the existing [rule and singleton controls](../../internal/storage/javaRdfRuleStorage.test.js).

#### SLICE-139 storage correction after `6e59bbd9`

Keep the last bound member weakly alongside its retained ID.
When the ID is stale, use the actual document registration without a mapper or the still-registered bound member when a mapper is configured.
Capture the index choice excluding the saving root at every identity priority.
Only a provisional ID actually selected before the emitted imports can act as a self barrier.
Keep the manager's public lookup unchanged.

The [rename controls](../../internal/storage/rdfStorageSwrlLookup.test.js) check both target forms and the absence of save-time callbacks.
The original blocked runtime observation for a renamed root masking a versioned import remains **unverified on that checkpoint**.
The later [public regression](../../internal/storage/rdfStorageSwrlLookup.test.js) at `8097050c` covers both writers, both target types, refusal on a conflicting data role and lossless reload with an annotation property.
The signed review, source trace and existing deferral and version controls are separate evidence.
Do not count them as execution of that blocked observation.

#### SLICE-139 storage correction after `024fd27d`

The proof covers one emitted root against the owner's frozen completed graph.
Capture the identity, retained and fresh document choices separately for each distinct root import key.
Choose between them only after the actual preparation establishes provisional self precedence.
An eligible self-import contributes no unfinished signature.
When identity lookup misses, use retained-ID fallback only for previously requested keys.
For a fresh lookup use the exact document without a mapper, or the proven registered member with one.
Reject an outside target only if that event actually selects it.
Do not predict future mappings, fetch unavailable targets or rewrite descendant histories.

#### SLICE-139 storage correction after `44ae530f`

Share the [registered-ID lookup](../../internal/loading/managedOntologyIndex.js) between manager reads and storage capture.
Only the manager may continue to a mapper.
Exclude the saving root at exact and first-name selection during capture.
A failed retained-ID lookup leaves a descendant edge unavailable.
Retain the edge key for later binding changes.
The originally bound direct member remains eligible for a separately justified fresh root lookup.
Capturing that member does not activate its signature.
The [index tests](../../internal/loading/managedOntologyIndex.test.js) check both priorities and the empty selection independently of the later public regression at `8097050c`.

#### SLICE-139 storage correction after `340737b0`

Pass the saving registration to both index selectors for every captured edge.
Without a retained ID, skip that registration before checking alternate names and versions, then use document lookup only on a miss.
With a retained ID, stop after the permitted name lookup.
The [pure index controls](../../internal/loading/managedOntologyIndex.test.js) exercise both priorities independently of the later public regression at `8097050c`.

### SLICE-140 · Qualify the integrated source and packaged consumer

**Outcome at `5e821fe1`.**
The corrected package passed the local default-build comparisons.
The earlier mismatch below belongs to the original build.

**Local comparison after `e39deda7`.**
Default bundling shortened the names of two public errors in the E6 and identity-collision controls.
A separate name-preserving build isolated that effect.
WebKit also created configurable nonenumerable numeric line and column fields pointing into the executing script.
The [error contract](../../io/io.test.js) requires stable package names and preserves actual supplied input coordinates.
Keep the original mismatches, the plain Error control, default build settings and all comparison fields.
Requalify the new package bytes independently in every consumer.
The local pack does not carry the stock release producer's dependency and distribution receipts.
Keep that qualification open.

**Trace** — REQ-128/134/135, AC-128/134/135, QA-128/134/135, DEC-149/150/151.
The release maintainer verifies the exact signed candidate.
Reuse the [integrated qualification procedure](2026-12-13-preserve-role-and-wine-performance.md#slice-128--qualify-the-integrated-source-and-installed-package) and its inputs.
Keep its ownership and remaining obligations.
Evidence-only work does not require an empty commit.

Verify entry points and content in the actual pack and installed ESM consumers, browser main thread and workers.
Exercise all sixteen grouped variants, the class-first neighbor and the full J10/R5 final-hit matrix.
Require the labelled E6 refusal and both successful E6 neighbors.
Use the actual installed entry and verify the loaded module identity.
The same tests against a checkout import cannot give installed-package credit.
Include E3 with a real collision control, a direct depth refusal and cancellation.
Check source/installed equivalence by structural result and identity at each supported consumer.
Confirm no development generator, Java driver, local path, trace or JVM enters the published graph.
Compare the browser provider projection with [the reviewed map](../../test/consumers/browser/import-map/reference-import-map.json) and [ADR 0014](../adr/0014-browser-provider-integrity.md).
Private file names alone do not justify provider pin changes.

Use the signed observations, work and runtime checks below.
Keep all eleven older comparison differences individually dispositioned.
A prior mismatch cannot excuse a new rejected load, changed limit or lost model.
If the package differs from the verified source, stop promotion at the failing consumer.
Keep the performance report and manual release facts unchanged.
Source tests alone cannot establish publication readiness.
Confirm zero development tooling (`fast-check`, JVM harness, local paths, or traces) enters the published package.
Verify the quiet-host 320-load paired benchmark (1.20 times wall and peak-heap ceiling).
It is M-2 in the [measurement plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#open-measurements-in-one-place), with the same limits.
On 25 December the owner decided that they [advise](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide).
Keep the preserve-mode publication hold and the open Mac and Linux `normative-v1` default measurements explicitly separate.
Run any separately authorized final Codex Security review only after all ordinary cumulative reviews are clean.

## Verification and evidence

### Maintained checks

These proposed commands use the repository root.
They were inspected during planning and have not been run as proof.
Node 26.15.0, npm 12.2.3 and the project Java selector were checked during planning.
Recheck the checkout, pinned tools, package lock, policy and actual caller before execution.
Use the existing Jest setup and teardown.
Keep the version-matched release oracle separate from historical distribution tests.

Start with the exact failing case before running the relevant groups.
Use each complete file to include renamed cases.

```powershell
npm test -- --runInBand --runTestsByPath model/rdfJavaRestrictionCompatibility.test.js model/behaviorParserSelection.test.js model/rdfConsumerCompatibility.test.js
npm test -- --runInBand --runTestsByPath internal/rdfjs/compactRdfGraph.test.js internal/rdfjs/graphPolicy.test.js internal/mapping/rdfReadView.test.js
npm test -- --runInBand --runTestsByPath internal/parsing/rdf/turtleStreamParser.test.js internal/parsing/rdf/n3SyntaxAdapter.resource.test.js internal/parsing/rdfxml/rdfXmlParser.test.js internal/parsing/rdfxml/rdfXmlSyntaxAdapter.resource.test.js internal/parsing/jsonld/jsonLdSyntaxAdapter.resource.test.js
npm test -- --runInBand --runTestsByPath internal/mapping/rdfToOwlTranslator.axioms.test.js internal/mapping/rdfToOwlTranslator.resource.test.js internal/mapping/rdfToOwlTranslator.conformance.test.js io/rdfParserMetaData.test.js
npm test -- --runInBand --runTestsByPath internal/mapping/multipleOntologyHeaders.test.js model/owlOntologyManager.importedDeclarations.test.js model/owlOntologyManager.rdf-publication.test.js internal/loading/managedOntologyIndex.test.js test/import-closure/public-contract.test.js
npm test -- --runInBand --runTestsByPath model/preserveRoleReplay.test.js model/preserveRoleSelection.test.js model/sourcePreservation.test.js scripts/java-toolchain.test.js governance.test.js
```

| Group above      | Claim and required additions                                                                                                                                                                                                                                                |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 · 133 onward   | Check public routing and compatibility. Add a dedicated development comparison driver and a proposed `model/javaRdfTraversal.test.js` for the fixed, generated and cross-route cases.                                                                                       |
| 2–3 · 134 onward | Check projection, sequence and actual provider admission. Include ordinary and injected provider controls. For the existing RDF/XML two-statement input with `maxQuads: 1`, require `RESOURCE_LIMIT_EXCEEDED` at 2 before mapping. A reordered adapter cannot make it pass. |
| 4 · 135 onward   | Check structural results, constructor guardrails, annotation and expression behavior, immutable metadata and actual residuals. Add proposed `internal/mapping/javaRdfTraversal.test.js` for stateful histories and first divergence.                                        |
| 5 · 138 onward   | Check declaration consumption, identity and lifecycle at manager registration. Extend with explicit retries, aliases and generated-node offsets.                                                                                                                            |
| 6 · 139–140      | Check untouched modes, earlier work bounds, execution identity and governance. Include all affected suites and the full repository run.                                                                                                                                     |

For changes to packed inputs, use the existing material and review-fact generators in that order.
Review paths and diffs before any write, then verify both without write options.
Never create an attestation for a human.
Confirm actual packed membership and maintain [provenance](../provenance/provenance.json), [rights inventory](../provenance/rights-inventory.json) and [governance tests](../../governance.test.js) against the new edition.
An unchanged file count is insufficient.

```powershell
node util/generate-third-party-material.mjs --write
node util/refresh-review-facts.mjs --write
node util/generate-third-party-material.mjs
node util/refresh-review-facts.mjs
npm run check:node
npm run check:version
npm run format:source:check
npm run lint:js
npm run lint:json-identity
npm run check:json
npm run verify:architecture
npm run test:boundary
npm run lint:package
npm run verify:npm-evidence
npm test -- --maxWorkers=3
```

Use the repository Markdown runner for affected documentation.
Validate this excluded plan separately.
Check whether shallow history or missing host capabilities skipped mandatory assertions.
Use [the integration checks](2026-12-11-post-0.1.0-runtime-and-release-remediation.md#integration-checks-and-denominators) for installed, browser, worker and downstream work.
The maintained [browser preparation](../../scripts/prepare-browser-consumers.mjs), [browser runner](../../scripts/run-browser-tests.mjs) and [installed-candidate qualification](../../scripts/qualify-installed-candidate.mjs) require their real inputs.
An unexecuted or ineligible consumer stays open.

### Independent and generated checks

Before edits, record the claim, predecessor, observer, failing input, passing neighbor and expected status.
Capture phase, ordinal, owner, lookup and capacity at the first differing visit.
Include role reads and writes, consumed identities, payload, output and failure.
Keep this instrumentation development-only.
If it changes behavior, discard the trace as proof and use the unmodified public observation.

- Generate valid small histories with an independent membership model.
  Use test doubles that omit a final hit, prune an empty literal subject or turn a snapshot into a live view.
  Also suppress an earlier unrelated addition to test last-axiom sensitivity.
  Require discovery outside any hard-coded seed case, plus passing neighbors.
  Check the real JDK order after each operation.
- Keep routine runs deterministic and bounded.
  Record generator, tool and lock versions, seed, size, number of runs, path and command `replayPath` where applicable.
  Use bounded JVM batches for qualification.
  Set execution, heap, output and launch budgets before the trial.
  Measure a representative cold start and repeated comparison first.
  Reduce batch size on truncation or exhaustion.
  Do not bless an incomplete comparison.
- Shrink only while the observed cause and preconditions survive.
  Re-observe changed inputs under the same protocol or reuse an outcome bound to all material inputs.
  Include parser, runtime, imports, settings, prior registrations and allocation history in validity.
  Keep original and reduced bytes, including independent repeat data on variable routes.
  Promote each confirmed failure to a durable public regression independent of generator version.
- Require fresh or verifiably reusable [observations](../designs/java-rdf-traversal/verification.md#regression-accounting).
  Cover the 426 and 270 targeted reads, 169 existing matches among 180 observations, and 90 isolation controls.
  Avoid double credit for overlapping inputs.
  Bind the available exact fixtures before planning a long replay.
  If only a description survives, distinguish a new reconstruction from verification of the original bytes.
  The earlier totals and stored tests cannot choose a new expected outcome.

#### Mandatory shift-left pre-review verification gates

Run all four reusable development-only harnesses locally before signing any checkpoint commit (SLICE-137 closure through SLICE-140) so defect classes are discovered before cumulative LLM review.

1. **Gate 1 · Multi-counter doubling-width work harness.**
   Maintain a dedicated test suite (for example, `internal/mapping/javaRdfWorkBounds.test.js`) covering parametrized constant-output adversarial shapes at widths `N` in `{32, 64, 128}`: bare singletons, labelled singletons, distinct physically-equal operands, undrained literal reifiers, shared DAG subtrees and wrapper chains above cached subtrees with late repeats, detached chains at cap, and wide 16,384-row subjects.
   Instrument all hot counters simultaneously (`CompactRdfGraph.termId`, `outgoing`, `hashCapturedKey`, `capturedKeysEqual`, `StructuralSet.add`, `walkExpression`, `JavaRdfAxiomAdmission.add`) and assert linear scaling (`C(128) / C(32) <= 4.5`).
2. **Gate 2 · Exhaustive proxy-factory cancellation harness.**
   Wrap `OWLDataFactory` in a `Proxy` that counts `M` total factory calls across a representative reifier, list, restriction, and annotation corpus.
   Then run `M` passes aborting `AbortController` immediately inside call `k` (`k = 1 ... M`) and throwing a sentinel error if call `k + 1` executes.
   Pair this with due-timer injection at every wide-subject accessor (`flat`, `chain`, `nested expression`, `eligibility`, `rule`, `annotation`).
3. **Gate 3 · Exhaustive handler arity, alias, and reifier matrix.**
   Maintain table-driven tests generating `[x, x]` (both identical IRIs and distinct structurally-equal blank expressions) for every RDF-reachable binary and N-ary OWL predicate under native and foreign factories, bare and reified, plus Turtle and RDF/XML storage round-trips, DAML and OWL11 aliases, and malformed or multi-valued reifier and nested `owl:Annotation` fields.
4. **Gate 4 · Seeded `fast-check` differential campaign against unmodified JVM 5.5.1.**
   Place the generator harness in `util/owlapi-reference/`, strictly outside shipped paths, exercising the `fast-check` (`>=4.11.0`) devDependency already declared in [`package.json`](../../package.json).
   Use syntax-tree-driven RDF arbitraries (3–12 statements combining declarations, restrictions, shared lists, reifiers, `sameAs`/`differentFrom`, nested annotations, `owl:imports`, and DAML aliases) batched in one JVM invocation, with fresh-JVM re-verification on any mismatch and pinned seed and reduced bytes on failure.

### Work and performance gates

Measure admitted events E and distinct rows U separately.
Record peak pending entries P, allocated capacity, live memberships and cache facts F, and retained output A.
Account for remap storage, generation and conversion peak, input text, retained empty maps and snapshots.
Count structural comparisons separately.
Separate live occupancy from cumulative work.
A sparse block saves space only when it preserves exact order and avoids repeated conversion or sorting.

Scale all-distinct inputs, early and dense repeats, block transitions and projected duplicates.
Vary shared lists, reified chains, collisions and imported fan-out independently.
Count lookups attempted and entries created separately.
Count actual reader visits, growth moves, snapshot copies, emitted values, callbacks and cancellation checks.
Require one prepared discovery scan without deferred passes and one full reconstruction.
A direct load does no manager discovery.
Preserve fixed pending sweeps with nested work charged separately.
Reject full-graph replay per member, per import or per duplicate, and unbounded retained views.
Show where capacity, tree transitions or required output dominate instead of claiming unconditional linear cost.

**Detect hidden rework.**
Hold the selected output constant while doubling excluded rows, repeated lookups or paths to the same import.
Compare counts of admissions, raw events, nested visits, copied IDs and distinct emitted structures.
Measure first construction separately from a second load and a graph released without reconstruction.
A set can hide repeated insertion attempts.
A cache can hide an expensive eager scan.
A doubled independent family that repeatedly revisits an unchanged prefix needs a first-divergence trace.
Do not infer a wall-time regression from counts or excuse a repeated scan because a timing sample was fast.

Check clocks and cancellation during projection, hashing, growth, suppression and release.
Include a long no-output run.
Exercise detached annotation matching without rescanning all chains for every reifier.
Use the existing cooperative controller and a due timer at the adapter.
A scheduler-call count alone is insufficient.
Verify exact abort identity, clean failure, prompt reader disposal and no publication after cancellation.
Test each exact boundary and one over at its real owner.
Cover input, term, XML nesting, blank-node, list, depth, time and axiom checks.

Retain the [fixed historical comparisons](2026-12-13-preserve-role-publication.md#historical-replay-and-evidence-custody), [resource gates](2026-12-13-preserve-role-publication.md#resource-and-performance-gates) and [signed measurement protocol](2026-12-13-preserve-role-publication.md#measuring-the-signed-correction).
Recheck input and driver hashes before execution.
Reconstruct missing material with a new identity and report the gap.
Do not relabel old measurements.

**Choose the actual comparison pair.**
For an inactive candidate, compare the ordinary public path for isolation and report private work separately.
At activation compare public readers through the same entry point on the signed parent and candidate.
If the parent already enables part of the reader, also compare the last fully inactive edition.
Include the signed pre-traversal runtime as an independent control against cumulative drift.
Retain the original pre-Java and pre-traversal controls even if a test-only checkpoint intervened.
If the intended correction changes a measured model, record the semantic difference before looking at timing.
Keep that row in the roster as noncomparable.
Keep it out of speed claims.
Do not substitute another model.
Resolve the missing cost comparison with the release maintainer before claiming the gate passed.

| Gate               | Decision rule                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Semantic replay    | Reconcile the 60,230 historical loads and 9,728 explicit choices, 7,508 smaller comparisons and 5,184 opposite-form loads. Preserve the approved 1,212 DEC-138 and 290 DEC-142 changes separately. Compare the same bytes across forms, including separate opposite-form runs where drivers shuffle before alternating. Zero unexplained differences.                                                                                                             |
| Preserve isolation | Plain, original tail and disconnected 64-link controls retain 326, 331 and 333 axioms and their exact roles. At most 25 passes, 98,977 lookups and 2.3 times the respective 32-link count. Do not infer preserve sign-off from these bounds. Keep the separate duplicate-family findings visible.                                                                                                                                                                 |
| Signed measurement | Verify exports against Git before and after, use both profiles and the eight [workload bindings](../performance/ontology-benchmark-fixtures.json) with [comparison fixtures](../../util/owlapi-reference/comparison-fixtures.json). Confirm complete models, formats and imports before costs. Preserve the OntoViBe local import. Retain the common base, prior runtime and immediate parent separately.                                                         |
| Paired comparison  | Run trials on both subjects. For each admitted pair use 16 cases × two subjects × two starting orders × five rounds, 320 measured loads. Use fresh workers and the maintained sampler. Measure separately from reviews and builds. Recheck a wall or sampled peak-heap median above 1.20 times its paired baseline in either order. Repeat the affected cases in both orders. A confirmed excess blocks promotion. Disagreement or missing proof is inconclusive. |
| Qualification      | Record busy-host refusals, raw rounds, working set, sampled heap and post-release retention separately. Require a quiet host for guard-dependent claims. Earlier busy runs are diagnostic only. Retain existing absolute release, browser, matched Java and installed package ceilings. A performance gain cannot compensate for a missing statement or changed identity.                                                                                         |

**25 December.**
The owner decided that the 1.20 limit and the matched Java memory limit advise.
Report a confirmed excess instead of blocking promotion, as described in the [measurement plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide).
Every other gate in this table still applies.

## Delivery, recovery and closure

**Local checkpoints.**
After acceptance and implementation authorization, bind the exact accepted plan separately if still uncommitted.
Keep the signed history.
Use the installed `committing-to-git` skill's `commit create` workflow exclusively, with detailed per-file messages and verified signatures.
Commit each completed slice after its checks and before review.
No new branch, worktree, push, external review, persistent environment change or release follows from this plan.

### Pre-signing sibling-sweep checklist

Before running `commit create` and launching the GPT-6.3 Astra Max review, audit `git diff <slice-base>` and verify every item below.

- Every new loop calls `cooperate()`.
- Every factory or callback invocation crosses the guarded cancellation boundary.
- Every private `JavaRdfSubjectView` read is cooperative.
- Every `StructuralSet`, `StructuralHashTable`, or equality check on compound native objects is `O(1)` or bounded across all measured widths.
- Every changed handler matches released `f760b3a4` and unmodified JVM receipts across both explicit Turtle and automatic Rio routes.
- All four [shift-left pre-review verification gates](#mandatory-shift-left-pre-review-verification-gates) pass.
- [`docs/provenance/rights-inventory.json`](../provenance/rights-inventory.json) and [`docs/provenance/provenance.json`](../provenance/provenance.json) are refreshed and verified without `--write` (`node util/generate-third-party-material.mjs`, `node util/refresh-review-facts.mjs`).

**Independent ordinary assurance.**
The owner's implementation amendment supersedes the [earlier overlapping review subjects](../designs/java-rdf-traversal/verification.md#how-to-verify-and-stop).
Run one cumulative native read-only Codex review from the repository root at each signed checkpoint, using GPT-6.3 Astra at Max effort.
Fix the review base at the parent of the first commit in the current slice.
Review the entire diff through the signed candidate, including the first commit and every correction.
Bind the full base and candidate SHAs, verify complete diff reads and require an explicit verdict.
For SLICE-133 the base is `ce393dd3c6c0c0f8bb50339a49b0252423ff19a9`.
SLICE-134 starts at the completed SLICE-133 tip.
Advance the base in the same way after each completed slice.
Reuse an already running or completed review of the same range.
Keep the historical comparison baselines, earlier evidence and all genuine findings.
Keep every attempt and witness, including incomplete reads.
Exit zero alone grants no credit.

**Owner amendment for the remaining SLICE-137 corrections only.**
Preserve the verified cumulative receipt and raw evidence from `c4e18c2c1d7d01576ec264f2563746f3e4084ccf` through `fd1d46a5a8d830a5d653ec9475585b6feca01ab9`.
From that tip, run one ordinary read-only native GPT-6.3 Astra Max review at the repository root per changed signed checkpoint, based on the immediately preceding reviewed checkpoint.
For a direct child use `review --commit <full-new-SHA>`.
Verify both endpoints, changed paths, a complete read of the correction, affected callers and dependencies even where unchanged, explicit dispositions of prior findings and the verdict.
Carry forward unchanged coverage only with prior receipts and Git object or diff evidence.
Retain the finding register and all verification gates.
Close on a verified clean correction without another cumulative review.
SLICE-138 restored the full cumulative rule from the final verified SLICE-137 tip through `a931d784`.
The owner approved a narrower scope for the remaining SLICE-138 corrections.
Use that full review as the anchor and the immediately preceding reviewed tip as each correction's parent.
In one ordinary read-only native GPT-6.3 Astra Max review at the repository root, read the entire signed correction, affected callers and dependencies even when unchanged, and the cumulative changes since `3dd38346` in `model/owlOntologyManager.js`, `internal/mapping/javaRdfTraversal.js` and `internal/mapping/javaRdfHeaders.js`.
Verify coverage, prior finding dispositions and the explicit verdict.
Carry forward only unchanged work established by Git identities and prior receipts.
Keep all validation gates and close on a clean result without a second review.
Restore full cumulative reviews from SLICE-139 onward, starting at the final verified SLICE-138 tip.

Compare actual public effects with the common base and the correct reference before classifying a finding.
Distinguish an introduced regression from an older difference and a new policy choice.
Group manifestations by the failed rule.
A speculative extension is not a new acceptance gate.
An actual lost match, false pass, caller-limit error or missed current contract remains blocking.
Existing preserve defects retain their own hold.
Any separately authorized native security assessment belongs to the designated owner.
It waits for the final candidate and resolution of ordinary findings.
No assessment is part of this planning work.

**Evidence and safety of effects.**
Use the [existing custody rules](../development/evidence-retention.md).
Bind commit, tree, retaining ref, signature, paths and package and fixture digests to the tested edition.
Include loaded binaries, environment, commands, results, skips and recovery.
Preserve independent evidence outside shipped paths.
Use local fixtures and controlled resolvers.
No real network fallback or second authorization call to obtain an oracle.
No new runtime telemetry, raw document logging or published local paths.
Never alter persistent user or machine settings as part of setup.

| Event                                                                                             | Required action, owner and resume condition                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New source, runtime or changed contractual assumption                                             | Mapping maintainer compares actual callers and previous proofs. Retain evidence with unchanged material inputs. Reopen only invalidated decisions. Missing release identity blocks claims that depend on it.                                                                                                                                  |
| Missing allocation evidence, conflicting stable outputs, novel refusal or mixed identity conflict | Comparison maintainer saves exact paired inputs, observed route, nearest passing neighbor and first different visit. The compatibility owner resolves new public behavior before dependent delivery. Continue independent controls.                                                                                                           |
| Repeated eligibility or ordering failure after a coherent repair                                  | Finish triage against the signed parent and common base. Preserve the smallest reproducer and alternative designs. Pause affected production edits until the causal model changes or the owner resolves a real choice. No graph-specific patch sequence.                                                                                      |
| Abort, interruption or failed verification                                                        | Preserve the index, checkout, original outputs and pending observations. Inspect the actual published state and signatures. Release owned temporary state only. Resume at the earliest incomplete operation with a fresh label. Never repeat a completed import or commit merely because its receipt was interrupted.                         |
| Failure at activation or after qualification                                                      | Hold the artifact and retain the current consumer and failure evidence. No automatic parser fallback. The release maintainer assesses an explicitly authorized signed forward fix or a separately verified prior edition. Reverting to either earlier baseline restores known defects. No schema migration or backfill is intended.           |
| Later authorized rollout                                                                          | The release maintainer compares the installed package against signed results and observes model changes, residuals, IDs, retries, retained imports and resources through existing channels. Halt promotion on unexplained differences. Package rollback cannot undo a prior external request or an application's use of a published ontology. |

**Closure.**
Require the four recorded decisions, all agreed Java cases and unchanged isolation controls.
Require affected and full verification, work and resource proof, current verdicts and real consumer qualification.
Record unresolved differences and external holds separately.
Match documentation to the adopted behavior.
This plan does not authorize release, close preserve-mode work or approve uncharacterized variable results.
