# Restore Java-compatible RDF annotations and speed up loading

**OwlAPI 0.2.0 · 22 December 2026 · HISEW R3 · Draft · Q1 settled**

## Direction and readiness

Return the right annotated ontology quickly, including on large imports.
A faster load that loses a label, suppresses an error or skips required work fails.
The owner's 22 December direction makes speed the primary performance outcome.
Spend bounded temporary memory when a representative load benefits.
Release inputs after use and keep supported loads within their existing resource contracts.
Do not optimize for a JavaScript-to-Java memory ratio.

This plan follows the [Java traversal plan](2026-12-15-java-rdf-traversal-implementation-plan.md) on the same direct HISEW route.
Use the existing design, [verification contract](../designs/java-rdf-traversal/verification.md), [behavior profiles](../compatibility/behavior-profiles.md) and [ADR 0019](../adr/0019-java-profile-source-inspection.md).
The signed starting point is `a85b79307d27420d2ba4084874e285fc9abcca56` on `oh-one-oh-plus`, initially clean.
The release reference is `v0.1.0` at `e2850685cc81cd434fc6b1a1bf0e6c47fbf4b9c7`.
Do not silently rebase observations when the implementation base advances.

- **Technically ready after acceptance.**
  Start with SLICE-141.
  Its first falsifier is an asserted intersection and a separately serialized copy under `owl:annotatedTarget`.
  The label must belong to the equivalence.
- **Owner decision settled.**
  Q1 authorizes recovery across equivalent named chains under DEC-155.
  Complete SLICE-141 and SLICE-142 before using the repaired models as the speed baseline.
- **Evidence status.**
  The measurements below describe the two historical builds or diagnostic experiments.
  No proposed production fix is verified.
- **Authority.**
  This is a planning document.
  Await shared understanding and explicit implementation authority.
  Drafting grants no implementation, migration, commit or release authority.

No further design choices are open.
If a controlled experiment falsifies a proposed optimization, follow its named fallback.
Escalate only new choices about supported behavior, release obligations or a real speed versus capacity trade-off.

The mapping maintainer integrates.
The parser maintainer owns physical RDF events.
The manager maintainer owns authorization, transaction visibility and recovery.
The comparison maintainer owns fixtures, independent replay and timing.
The compatibility owner approved DEC-155 and owns any future change in supported behavior.
The release maintainer retains the existing release gates.
Retain REQ-128 to REQ-135 and DEC-145 to DEC-154 for the operations they govern.
These slices continue their numbering.

### Q1 · When do duplicate chain heads denote one recoverable axiom?

**DEC-155 · Approved by the compatibility owner.**
The owner answered “Yes” to Q1 in the first decision round.
A named superproperty has two well-formed lists with the same named properties in the same order.
A third list is the reified target and carries a label.
The [current test](../../internal/mapping/javaRdfAxiomSettlement.test.js) deliberately keeps a bare chain and visible unparsed metadata.
The released Java reader and 0.1.0 retain the annotation in the reduced RDF/XML case.
The maintained adverse case is Turtle.
Reproduce both spellings through the real routes before moving the test.
Apply the decision to equivalent RDF inputs across syntaxes.

**Approved behavior.**
In Java-compatible mode, treat multiple heads as one logical target only for that same owner and ordered RDF chain.
This applies even to one label over multiple equal heads.
Retain each authored occurrence, each independent validation and every distinct annotation set.
Do not select a physical winner.
[OWL annotations affect structural equality](https://www.w3.org/TR/owl2-syntax/#Axioms), so a merge into one axiom with the union of all labels is also wrong.

This supersedes physical uniqueness only for equivalent named property chains in the selected Java-compatible path.
Document that narrow exception in the [behavior profiles](../compatibility/behavior-profiles.md) with SLICE-142.
Keep existing rules for missing or reversed targets, ambiguous expressions, strict mode and normative behavior.

## Evidence and acceptance ledger

For delivery start with [SLICE-141](#slice-141--match-a-copied-class-containing-a-list).
Use the [speed decision](#speed-and-resource-decision) before retaining an optimization and the [campaign recipe](#campaign-recipe) at integration.

The local investigation is retained under `E:/OwlAPI-evidence/paired-a85b7930`.
Use `results.json`, `cases.csv` and `investigation/receipt.json` to locate and verify the underlying observations.
The receipt SHA-256 is `9f036fe9960d41112a48e80aa090dcc95b68fc9ece6765ffa5471819288a0ad8`.
The results SHA-256 is `6d0cfe6426e094999f39e79e49c0438f107a31ef0e08f3d76fa0046f41da2ff4`.
Keep local artifacts outside the package.
A clean checkout must be able to rerun the maintained suite from the pinned inputs.
Recover unavailable evidence through [custody](../development/evidence-retention.md) or generate a separately identified observation.

Use the [catalogue](../../util/owlapi-reference/comparison-fixtures.json) IDs with prefix `obo-` and the Java profile with compatible parsing.
Numbers below are root axiom counts and unparsed statement counts with annotations enabled.
The marker-only and combined columns are historical in-memory experiments.
SLICE-141 must reach the marker-only column.
SLICE-142 must reach the combined column.

| Root    | Current axioms / residuals |  Marker only |  Both fixes | Annotated variants to recover                |
| ------- | -------------------------: | -----------: | ----------: | -------------------------------------------- |
| agro    |                29,677 / 66 |  29,677 / 60 |  29,683 / 0 | 1 subclass, 12 chain                         |
| ecao    |               110,122 / 24 |  110,122 / 0 | 110,122 / 0 | 4 equivalences                               |
| ecocore |                70,114 / 10 |  70,114 / 10 |  70,115 / 0 | 2 chain                                      |
| ohpi    |              160,504 / 151 | 160,503 / 10 | 160,504 / 0 | 9 equivalences, 8 domains, 5 ranges, 2 chain |
| pso     |                45,371 / 30 |  45,371 / 30 |  45,374 / 0 | 6 chain                                      |

Use both partial repairs to detect shallow success.
AGRO with the chain change alone has 29,683 axioms but six subclass rows remain.
OHPI with only that change has 160,505 axioms and 141 residuals.
The marker repair leaves 110 residual statements on four roots.
SLICE-142 must recover all 22 variants across 11 chain bodies and clear those residuals by actual consumption.

The two mechanisms account for 27 expression variants and 22 chain variants, with 281 unparsed statements.
Each experimentally restored Functional Syntax file exactly matched the Java-verified 0.1.0 file.
OHPI's unchanged total hides one extra anonymous assertion and one missing axiom.
For an independent check, AGRO's RO_0002329 has the ordered chain BFO_0000050 then RO_0002215.
Its two payloads include a string and a boolean spelling of true with distinct expanded properties.
ECAO's UBERON_0012082 must retain source FMA on its equivalence.
Compare all axioms, typed values, annotation owners, IDs, imports, closure members and ontology annotations.
Check anonymous correspondence, diagnostics and residuals.
Use one consistent bijection of anonymous individuals within each document scope.
Explain ordering or serialization differences separately.
Equal totals are insufficient.

### Evidence hierarchy

1. Preserve the existing JS contract and owner dispositions, including stricter failure behavior.
   The [OWL mapping, Table 17](https://www.w3.org/TR/owl2-mapping-to-rdf/#Parsing_of_Annotated_Axioms) uses the same RDF target.
   Recovery of a distinct copy is a profile extension.
2. Inspect the pinned [collection producer](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/StartRDF.java#L440-L497), [chain reader](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/TripleHandlers.java#L1733-L1755) and [reification handler](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/TripleHandlers.java#L2368-L2398).
   Record the questions, independent observations and limitations in [compatibilityResearch](../provenance/provenance.json) with each adopted change.
   No translation or copying of upstream code.
3. Independently use the unmodified [locked OWLAPI 5.5.1 distribution](../compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json), the selected Temurin 25.0.5.1+2 and the actual public reader.
   Check ordered JAR identities, loaded classes, source bytes, syntax, configuration, manager history and failure phase.
   Explicit RDF/XML is decisive for these five cases.
   Record automatic selection and Turtle routes separately.
4. Retain the investigation's `matrix.json`, `java.json`, `verification.json` and `event-order.json`.
   The 33 reduced inputs yielded 66 JVM observations across annotation settings.
   Only 20 selected cases had automated annotation-count and residual comparisons in that experiment.
   Write independent full expected values and negative controls for whichever cases are adopted.
   Do not copy the prototype into the package or derive expected answers from the candidate.

### Trace and sequencing

| Slice     | Requirement                                  | Acceptance                                                  | Quality scenario                                          | Decision |
| --------- | -------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------- | -------- |
| SLICE-141 | REQ-136 · Keep copied class annotations      | AC-136 · Restore the marker-only column                     | QA-136 · Change just one cell type or extra field         | DEC-156  |
| SLICE-142 | REQ-137 · Preserve chain variants            | AC-137 · Restore all 22 chain variants                      | QA-137 · One, two and three physical heads                | DEC-155  |
| SLICE-143 | REQ-138 · Spend identity work where it pays  | AC-138 · Preserve every admission and improve measured time | QA-138 · Unique small bodies versus repeated wide values  | DEC-157  |
| SLICE-144 | REQ-139 · Bound rule exclusion work          | AC-139 · Retain only needed rule evidence                   | QA-139 · Unrelated reifiers with zero, one and four rules | DEC-158  |
| SLICE-145 | REQ-140 · Avoid unnecessary diagnostic state | AC-140 · Preserve ordered effects and validation            | QA-140 · Late evidence and quiet-mode malformed tails     | DEC-159  |
| SLICE-146 | REQ-141 · Keep small pending groups cheap    | AC-141 · Preserve exact order or keep current store         | QA-141 · Growth during a destructive visit                | DEC-160  |
| SLICE-147 | REQ-142 · Prove integration                  | AC-142 · Reconcile the entire corpus and package            | QA-142 · A faster but incomplete result fails             | DEC-161  |

Land semantic changes first.
Freeze their accepted result as the oracle for subsequent optimizations.
The marker-only checkpoint is intermediate.
The integrated correctness baseline includes the chain repair.
Run the performance slices separately so the marginal benefit and rollback unit are known.
Compare each retained optimization against its own parent and then against the combined build.
Do not add estimated savings.
If the same ownership failure recurs after redesign, freeze a minimal paired witness.
Reassess the decision before another correction.
Rule and diagnostic fixture design can proceed independently.
Serialize changes to shared traversal state and all timed experiments.
When a candidate fails its experiment, leave the original mechanism in place and continue independent work.

## Invariants across all slices

- Select only resolved `java-owlapi-5.5.1` with compatible mapping, including its default.
  Keep the omitted-profile default normative.
  Preserve strict, preserve and every normative mode.
  A shared matcher needs an explicit owning context, never a guess from an absent callback.
- Keep the existing public factory, RDF/JS API, error shapes, module exports and formats.
  Native acceleration requires the existing original-factory operation and immutable-value proofs.
  An overridden method, supplied proxy, subclass or foreign value follows its supported path.
  A foreign receiver alone does not disqualify an eligible native value.
- Preserve the original event, graph, receiver, source positions and typed lane separately from the normalized value.
  Physical evidence governs validity and claims.
  Logical identity governs membership.
  Construction identity governs substituted values including nested source arity.
  Each visit owns effects, callbacks, payload, last addition, warnings and quota.
- Keep one prepared graph per attempt.
  Discover before authorized dependency work.
  Reconstruct at the real visit, transfer once and commit or discard exactly once.
  Preserve signature visibility, mapped aliases, cycle barriers, provisional identities and independent authorization.
  No network activity from a lookup, projection, serializer or benchmark fixture.
- Preserve callback order, original errors and the cancellation reason.
  Honor due turns before another dependent operation, refusal or publication.
  Count work inside indexing, sorting, hashing, reporting and teardown.
  No synchronous full scan hidden behind a hot accessor.
  Keep the inactive synchronous reader synchronous.
- Changes are private to the load.
  No global cache, duplicate ontology, public switch, alternate parser, dependency or relaxed limit.
  No persistent data migration.
  Existing saved ontologies cannot regain lost annotations without the original source.
  Support explicit reload into a fresh manager and structural comparison before a caller replaces saved data.

## Delivery slices

### SLICE-141 · Match a copied class containing a list

**DEC-156 · Correct the comparison projection.**
The XML adapter gained the real type marker at `6842980b`.
Its [collection path](../../internal/parsing/rdfxml/rdfXmlParser.js) has to keep emitting and charging it.
The [stream handler](../../internal/mapping/javaRdfTraversal.js) consumes it separately.
The [authored view](../../internal/mapping/javaRdfSubjectView.js) can legitimately still show three statements.
The [repeated expression reader](../../internal/mapping/repeatedClassExpression.js) expects exactly two.
This rejects the copy before the reified operation can run.

Start with an unmodified parent red case through the manager and direct translator.
Use a copied intersection under an equivalence with a direct typed label.
Change only the list encoding between collection syntax, explicit first/rest and a marker on either side.
Keep an exact shared blank target as a positive.
A second constructor or extra cell field must leave the unsafe copy unclaimed.
A fix limited to the XML writer or the first eligibility check can pass an exact-target test while failing the copy.

Apply a single bounded rule to both eligibility and signature construction in the Java-compatible path.
A complete list cell may contribute exactly one first and one rest plus at most one exact named `rdf:type rdf:List`.
Check physical multiplicity before collapsing fields.
Preserve exact repeats, literal and resource lanes, source handles, allocation history and original charges.
Exclude just that optional marker from shape comparison.
Use original RDF terms at the physical boundary.
The [vocabulary](../../internal/mapping/javaRdfVocabulary.js) can fold a DAML predicate into rdf:type before the subject view deduplicates it.
Keep a bounded distinction during the existing cooperative pass so an alias cannot disappear behind the first origin.
Check a lone DAML spelling, both orders with the real marker, and an exact repeat.
An alias alone or an additional distinct alias must not gain the optional-marker allowance on this repair.
If this conflicts with a prior alias control, preserve that outcome and isolate the pair before widening.
Preserve [physical cell checks](../../internal/mapping/javaRdfLists.js) for first/rest and both lanes.
A projection at the matcher or a private adapter supplying the same evidence is acceptable.
Do not filter the whole dataset or mutate the live slot store.

Reject recovery for other types, literal type objects, extra fields or conflicting first/rest.
Also reject shared copies, cycles, crossing joins, ambiguous bases and over-budget walks.
Keep established typed refusals on actual malformed reads.
Distinguish `eq-shared`, where the target is the very same asserted blank, from a detached copy with a second incoming edge.
The first stays attached by identity.
The second gains no recovery from this change.
Add a literal List object, a distinct second type, and an extra cell comment separately.
Require the independent comment to survive where enabled.
Preserve the first one-over quad failure including the marker.
Test original and repeated equal subtrees, nil tails and exact/one-over limits.
OHPI keeps its declared rdf:type annotation, 88 anonymous individuals and the qualified minimum.
Preserve the independent unused-literal control.
No global suppression of `owl:minQualifiedCardinality`.

Extend [repeated expression tests](../../internal/mapping/repeatedClassExpression.test.js), [consumer compatibility](../../model/rdfConsumerCompatibility.test.js) and [settlement tests](../../internal/mapping/javaRdfAxiomSettlement.test.js).
Test string and seven-byte stream, both annotation settings and compact and supplied datasets.
Include Turtle and explicit and automatic RDF/XML.
Check actual label values and first failure.
Confirm marker charges in [streaming roles](../../internal/mapping/javaRdfStreamingRoles.test.js) and [capture limits](../../model/javaRdfCaptureLimits.test.js).
Replay all five roots against the marker-only column before implementing DEC-155.

### SLICE-142 · Recover duplicate named chains under DEC-155

Retain the exact-live-first rule and the [existing ordered chain signature walk](../../internal/mapping/rdfToOwlTranslator.js).
Change only the decision at a detached chain miss.
The current index marks the second physical match ambiguous.
Prove the same named superproperty and ordered named members, including repeats, at the relevant use.
Unrelated sequences on that superproperty remain independent.
Use the exact signature of a validated, nil-terminated, named RDF vector, including a hash collision control.
That evidence can authorize redispatch of the represented operation only.
It cannot prove equal future factory returns or transfer validation between physical heads.
Do not speculate on a supplier to decide the match.
Test a stateful supplier and the same supplier throwing on its second call.
Preserve the actual callback receiver, order and error identity.
No retry or native substitution.
Revalidate a list first translated as a key or disjoint list under the chain borrowing rules.
Check member order, omitted literals and current depth.
Keep the existing typed incompatibility or limit on real acquisition.
If candidate identity requires consuming a live slot speculatively, withhold that recovery.

The [list reader](../../internal/mapping/javaRdfLists.js) controls physical acquisition, arity, provisional dependencies and member kinds.
Keep its effects, limits and failure order.
A match authorizes dispatch on the represented copy.
It never grants permission to claim an arbitrary asserted neighbour.
Keep present exact-claim, replacement and quota decisions with [axiom admission](../../internal/mapping/javaRdfAxiomAdmission.js).
Each payload drains once.
Each distinct annotation set survives independently.
Equal annotated values settle once.
If the only candidate is missing, reversed or unproved, leave the detached reifier unmatched.
Preserve earlier failures and existing outcomes outside duplicate named chains.

Before migrating the deliberate ambiguity test, freeze the before result.
Two equal assertions and one copied label yield one labelled chain.
Two distinct payloads yield two separately labelled chains.
Use boolean true versus string true, distinct properties, empty payload, repeated labels and reversed event order.
Test an independent chain, exact live target, different member, shared suffixes, inverses and missing tail.
Check quotas, cancellation and foreign factory behavior.
Vary head count independently of copies.
Equal counts cannot authorize recovery.
Retain the complete terminal suffix cache and the cap frontier.
No repeated scan per reifier.

Replace the superseded duplicate-head refusal with a positive regression.
Keep missing and different targets as independent negative controls.
Preserve the historical observations and locked Java results.

**Specific policy discriminator.**
Use the archived `chain-equal-count-unrelated`.
Two A/B assertions accompany a copied A/B labelled x and a copied A/D labelled other.
Require only labelled A/B and five unclaimed A/D rows, including the owner's type, three fields and label.
Check the precise occurrence identities and residual provenance.
Java also constructs A/D here.
That broader behavior remains outside the requested repair.
Preserve current JS refusals or visible nonmatches for `chain-missing`, `chain-reversed`, `eq-extra-cell`, `eq-extra-constructor` and `eq-ambiguous`.
Use [the settlement suite](../../internal/mapping/javaRdfAxiomSettlement.test.js) through direct and manager routes in both input forms and both annotation settings.
For an isolated valid chain fixture without a declaration, cap zero fails at first justified admission.
One final variant fits at one.
Two unequal variants fit at two and fail at the second distinct admission with cap one.
Check duplicate last addition, late bare suppression and no transient double charge.

### SLICE-143 · Speed up the common assertion and declaration path

**DEC-157 · Reuse the structural sink.**
The tip already bypasses full identity preparation for ordinary unannotated fixed-shape assertions.
Extend [admission](../../internal/mapping/javaRdfAxiomAdmission.js) only for native bare declarations and named-to-named subclasses outside replacement.
Require proof that no nested construction evidence can be lost.
Keep the [emission owner](../../internal/mapping/javaRdfTraversal.js) responsible for capability, callback completion and the due-turn check.
Recheck actual pending, removed and sink membership at every visit.
Keep repair of property uses after settlement and before publication.

First compare the narrow ground-only change on MRO, ICEO and VBO with a same-session unchanged control.
Separate the earlier experiment's bypass for shallow annotated assertions.
That shortcut does not follow from the evidence.
Keep annotated values on the established path in this slice.
If the ground-only trial leaves a material cost, measure shallow annotations as separate discovery.
Require a bound across long literals, repeated labels and shared children before proposing that extension.
Exclude inverses, nested expressions, unknown structural protocols and overridden operations.

In [admission tests](../../internal/mapping/javaRdfAxiomAdmission.test.js) check both sink types, count every actual addition and verify the exact published representative.
Test replacement at cap one and duplicate admission at cap.
Check empty redispatch, first removal, an unrelated last addition and later bare insertion.
Reverse the order of labels with nested source counts two and three.
Count keys, hashing, equality, projection checks, body stripping and retained entries through settlement.
Add long, equal-prefix IRIs and fresh wrappers of equal logical bodies.
Test property repair after replacing a bare declaration.
Repeat with two differently annotated declarations for that IRI.
A unique surviving data declaration can justify a typed repair.
Two distinct surviving declarations cannot.
Check the final axiom and annotation owners, even when the candidate count is unchanged.
Demonstrate the avoided work through direct and manager paths, then apply the speed decision below.

### SLICE-144 · Validate rule labels without retaining unrelated subjects

**DEC-158 · Keep the authored selector, narrow its retained result.**
The [rule visitor](../../internal/mapping/rdfToOwlTranslator.js) walks reifiers before ruling out nested rule annotations.
The [subject index](../../internal/mapping/javaRdfSubjectView.js) retains multiple structures for each.
On VBO, 25 rules induced inspection of 85,740 reifiers.
A release-after-read experiment reduced live heap at the rule boundary from 846 to 576 MiB.
On CDNO, discarding entries alone barely changed time.
Optimize construction first.
Check retained cost at the rule boundary and at return with the same model alive.
At 2,048 owners the historical index count grew from zero without rules to 2,049 for one rule.
Do not infer a per-rule full rescan from that observation.

Use the existing authored row iterator and shared reifier field selector.
Collect just enough evidence for the marker choice, source, predicate and target in one cooperative visit.
Retain relevant exclusion keys for actual rule payloads or a demonstrably cheaper equivalent.
Preserve the authored owner across remapping and the distinction between absent and invalid input.
Give `owl:Axiom` priority.
Select modern fields independently before their supported legacy fallbacks.
Never hide a malformed modern field.
Count physical sources before normalization and require a named predicate.
Keep converted literal equality separate from spelling.
Resolve a pending preparation before use, publish only a complete result and preserve synchronous prepared reads.
Never claim during exclusion, evict a shared entry indiscriminately or build another full-graph index.

Share completed immutable exclusion evidence across both visitors within one `readRules` call.
Include detached validation.
Keep per-visitor bindings, actual claims and payload eligibility local.
Do not lift errors ahead of an earlier rule or reuse a negative result from an incomplete read.
Handle indexed first literals and other list fields as well as authored and effective rule receivers.
Bound retained exclusion keys by actual candidate payloads after validation.
Hold one relevant label fixed and grow unrelated predicates and literal targets on that same subject.
Interleave named, blank and detached rule owners.
Count scans across both visitors.
Avoid a payload scan per reifier.
Build a full subject view only for a later grammar use that needs it.

Use [rule claims](../../internal/mapping/javaRdfRuleClaims.test.js), [rule inputs](../../internal/mapping/javaRdfRuleInputs.test.js), [subject view](../../internal/mapping/javaRdfSubjectView.test.js) and the [storage lookup control](../../internal/storage/rdfStorageSwrlLookup.test.js).
A valid direct rule label survives.
A nested label still fails with `UNSUPPORTED_CONSTRUCT`, even when standalone annotations are off.
Test mixed spelling, conflicting aliases, missing sources and an unrelated malformed owner after a valid owner.
Include ordinary annotations, detached and remapped reads, warm access and interrupted first preparation.
Require exact first failure and no later callback.

Independently grow unrelated owners, eligible labels and rule count.
At 128, 512 and 2,048 ordinary reifiers, vary zero, one and four rules.
The four-rule control built 2,052 entries.
It performed one broad pass.
Count actual inspected rows, full entries, retained exclusion keys and materializations.
Require no full entry just for an unrelated reifier and no multiplication by rule count.
Keep the same non-rule digest, rule annotations and zero leftovers on the positive fixture.
Test VBO, FOVT and CDNO with MRO and ADO as no-rule controls.

### SLICE-145 · Avoid work that cannot affect a diagnostic

**DEC-159 · Establish finality at the existing owner.**
Test two independent candidates separately through public loads.

1. In the [punning ledger](../../internal/mapping/propertyCategoryPunning.js), prove when the current local declaration already makes a candidate permanently ineligible.
   Share the sufficient condition with final resolution.
   Use the monotonic explicit annotation-declaration set at the visit.
   Prove the result even when final resolution chooses object, data or annotation.
   Keep the separate declaration-conflict notice.
   A current inferred category cannot supply this proof.
   Preserve warning order, counts, recovered indexes, fallback owners and other dependencies.
   Do not backdate later declarations or suppress inferred, mixed or unresolved evidence.
2. In [the existing scope](../../internal/mapping/javaRdfTraversal.js), allocate provisional cell and tail sets only when unresolved validation can still need them.
   Completion, validation, structural use and reporting to rules are different facts.
   Check the individual record's validation state before dropping evidence.
   A record started before end of input may need validation after it.
   Keep the dependency sequence and pairing credits until the last entitled consumer.
   Quiet mode must validate a shared provisional list even with zero retained members.

Use [punning tests](../../internal/mapping/javaRdfPunning.test.js), [lists](../../internal/mapping/javaRdfLists.test.js), [stream effects](../../internal/mapping/javaRdfStreamEffects.test.js) and [scoped expressions](../../internal/mapping/javaRdfScopedExpressions.test.js).
Bracket each suppressed candidate with two real warnings and compare exact order, codes, terms and counts.
Run declarations early and late.
Cover conflicting object and annotation roles, anonymous fallback and recovery before a self-use warning.
Test provisional duplicate first/rest and late malformed tails separately.
Require the earlier disjoint-branch diagnostic multiplicities 2/1/2 and original abort reason.
Measure surviving candidates and allocated sets on ICEO, MRO, VBO and CDNO.
Keep or drop each change on its own evidence.

### SLICE-146 · Decide whether a smaller pending representation earns its cost

**DEC-160 · Conditional experiment.**
The [pending values](../../internal/mapping/javaRdfPending.js) already store the first event inline.
The proposed change targets the predicate group under a subject and typed lane.
VBO had 192,656 of 212,695 nonempty groups with at most four predicates.
That distribution justifies a trial, not a threshold or a rewrite.

Start with a single-entry representation or another measured small layout under the existing [order engine](../../internal/mapping/javaRdfOrder.js).
Keep one authority for lookup, iteration and promotion.
Use existing compact graph handles where stable and keep actual foreign handles elsewhere.
Promote with the same prior capacity, encounter order, key identities, collision history and current values.
Do not reset historical capacity when shrinking.
A hit can cause growth.
Keep tree transitions, deletion and reinsertion and the first-literal empty subject.
Preserve physical head conflicts and exact event origins.
Promotion must preserve both the captured child and its PendingValues leaf identities.
The iterator snapshots subjects when a pass starts, predicates upon reaching that child, then its values at the leaf.
Test mutations just before and after each snapshot.
An insertion into a captured child before the predicate snapshot can still be visible.
A new child replacing a deleted one cannot enter that pass.
Keep an authored alias conflict observable after promotion and check repeated width oscillation.
Maintain cooperative progress and discard unfinished state on failure.

Compare the small representation against the existing store and an independent expected visit ledger.
Use [pending](../../internal/mapping/javaRdfPending.test.js), [order](../../internal/mapping/javaRdfOrder.test.js), [hash](../../internal/mapping/javaRdfHash.test.js), [dispatch](../../internal/mapping/javaRdfDispatch.test.js) and actual public mixed histories.
Test promotion boundaries, distinct and equal spreads, treeification, split, grow-on-hit and stale keys.
Exercise resource and literal lanes, failed construction and abort during active snapshots.
Grow subjects separately from width, collision depth, reinsertions and emitted values.
Charge retained capacity and promotion copies.
Bound total migration by actual entries and avoid promotion churn.
Retain the current store if a candidate skips checks, slows common inputs or adds complexity only to save memory.
A measured no-change decision closes the experiment without an empty commit.

### SLICE-147 · Qualify the integrated reader

**DEC-161 · Compare complete accepted work.**
Use the existing [suite](../../util/owlapi-reference/README.md) with its [catalogue](../../util/owlapi-reference/comparison-fixtures.json).
Run the actual public entry points with normal provider selection.
Compare with the starting tip for overall impact and the correctness-only checkpoint for isolated speed.
Use 0.1.0 for the historical gap.
Retain the parent of each change for a focused paired comparison.
Avoid repeating a whole corpus for every local experiment.

Reconcile all 356 IDs per full build, across 89 roots, two profiles and both strict and compatible modes.
Preserve earlier import closures and the extra preserve-mode controls outside this grid.
A tip that passes only the previous 84 receives no credit for the other five.
Require 89/89 Java-profile compatible structural matches, including the 84 previously matching roots.
Restore all 49 annotated variants on the five affected roots with zero residuals and no new losses elsewhere.

Retain affected installed ESM, browser, worker, storage, release and recovery obligations.
Compare source and packed behavior by exact bytes and loaded entry identity.
Verify Turtle and RDF/XML on both sink types.
Check exact labels on readback and reject lossy output before opening the target.
Keep checks on the actual emitted document with frozen imports, no load during save and no partial output.
No new provider or toolchain pin, second reader or release manifest.
Keep actual unverified consumers and platform obligations open.
Check real package-root ESM loads and the reviewed browser map on both main thread and worker.
No internal import establishes a public boundary.
Bind the actual tarball, installed graph, lock, runtime and loaded modules.
Follow [ADR 0014](../adr/0014-browser-provider-integrity.md) for the browser graph.
Keep the original default Vite error names, coordinate omission, cancellation identity and explicit parser locations.

## Speed and resource decision

**Compare equivalent work before optimizing.**
Across 84 unchanged Java-profile pairs, warm time rose 13.3%, cold time 7.0% and cold peak RSS 35.7% against 0.1.0.
These are medians of per-root ratios.
These were two JavaScript builds.
The 26 comparable root files of at least 10 MiB all increased peak RSS by over 20%.
VBO and MRO added about 985 and 913 MiB respectively.
VBO live heap after forced collection was about 846 MiB at the rule boundary and 115 MiB on return.
Peak pressure, allocation volume and retained memory need separate observations.

**What would change the rollout decision?**
Suppose reuse speeds up Extended but raises temporary JS memory.
Keep the candidate in contention if the extra state serves a demonstrated use and is released on all exits.
Verify the same load on the smallest supported envelope for that workload.
If it now fails, misses a deadline or starves another admitted load, narrow or reject the optimization.
If a lean design discards prepared evidence and rebuilds it per rule, count that work in the same comparison.
Prefer the simpler fast design that fits the existing envelope.
Do not add a second implementation solely to beat the JVM on memory.

- Prioritize absolute time saved on large and frequently used loads.
  Report per-root medians and ratios by profile and mode.
  Separate cold time, total peak working set, initial footprint, peak increase, sampled heap and retention.
- Use warm manager-load time for the paired-corpus comparison.
  Keep acquisition-inclusive time, cold starts and the 16-case sampler's final turn separate.
  Preserve `wallMs`, `operationMs` and `postOperationMs` where the [sampler](../../util/benchmarkSampling.mjs) provides them.
  Do not mix timing with instrumentation or forced GC.
- A speed optimization needs repeatable wins on its intended inputs with the same results.
  Report small absolute effects and disagreement.
  If order changes the conclusion, investigate noise, mark it inconclusive and keep the simpler path.
  Do not optimize the aggregate by excluding slow roots.
- Spend bounded working memory on useful reuse.
  Require a demonstrated speed benefit for extra retained state, measured occupancy, a lifetime and a release point.
  Reject cross-load growth, lost capacity, avoidable duplication and gains bought by changing resource policy.
  Keep simple architectural cleanups only if they remove measured waste without a material speed cost.
- The [per-workload JS/Java working-set comparison](../performance/java-js-memory-budgets.json) belongs to separate matched qualification.
  This JS-only study cannot score it.
  The standing inclusive 2.00× matched Java peak working-set limit applies only in its declared envelope.
  The earlier 2.00× Java warm time aim is aspirational.
  Keep both separate from the JS-to-JS experiment and the speed-first prioritization.
  Preserve published limits and [existing comparison rules](../../util/owlapi-reference/comparison-verdicts.mjs) unless separately changed by the owner.
  On a conflict, report the speed and resource trade-off for that workload without inventing a waiver.
- Keep the [16-case checks](2026-12-15-java-rdf-traversal-implementation-plan.md#work-and-performance-gates) for regression continuity.
  Recheck a wall or sampled-heap ratio above 1.20 in either order in both orders.
  A confirmed excess holds promotion under that rule.
  A busy diagnostic cannot establish a quiet-host claim.

## Verification and release

### Architecture and cost checks

Reuse the current package-owned mechanisms.
This is a repair to existing functionality.
The parser owns source events and physical limits.
The subject view owns cooperative authored lookup.
The live store owns claims.
The rule visitor and detached readers consume those views.
The transaction alone decides membership and publication.
Check the public manager, direct translator, SWRL, property repair and pre-sink writer proof as consumers.
Read back actual Turtle and RDF/XML bytes using the owner and a same-profile foreign saving manager.
Confirm no new import, mapper or authorization call on save and no sink opening on refusal.

Keep the [order engine](../../internal/mapping/javaRdfOrder.js), [compact graph](../../internal/rdfjs/compactRdfGraph.js), [model projection](../../internal/collections/structuralProjection.js) and typed factory as single sources of their respective decisions.
A JS insertion-ordered map cannot supply Java's observed bucket and collision history.
A generic RDF canonicalizer cannot decide reifier eligibility or reconstruct an occurrence's visit effects.
No new package, parser, service, shim or third-party source is selected.
A need for one reopens software selection, licensing, consumer validation and architecture review before adoption.

Vary statements, lexical bytes, subjects, per-lane width, list cells, copies and distinct shapes independently.
Vary reifiers, rule payloads and emitted output too.
Count cold setup and release as well as read calls.
Include forced hash collisions and equal-but-distinct wrappers.
Look for a product of independently growing quantities even where final output is constant.
Scope proofs to graph, attempt, operation, role and owner.
Include source metadata, budgets and completed dependencies.
Check current mutable eligibility, imports, warnings, claims and quota on each actual use.
Do not share pending state across attempts or managers.
Allow storage proportional to required output and bounded working indexes.
Reject repeated subtree expansion, order rebuilding on unrelated visits and accumulated abandoned state.
No new production telemetry or repeated whole-model serialization inside timing.

**Threat and recovery controls.**
Test malformed lists, pathological depth, long shared prefixes and crowded buckets.
Abort with a partially built cache.
Retain existing input, expression, time, list and output limits.
Keep original I/O authorization and zero external resolution during offline tests.
Use real parsers, native model operations and sinks.
Substitute only external retrieval, controlled cancellation and deliberately supplied factory behavior.
On a failed root leave no attempted registration or private graph visible.
Keep independently completed dependencies, require a clean retry and observe closure on that same manager.
Check overlapping loads in both completion orders.
No shared mutable authority or serialized user callback.
Keep raw fixture content and diagnostic exports in the authorized evidence location.

### Local proof

Begin each slice with the exact failing observation and the strongest passing neighbour, measured on the real parent.
Run the named suites from the repository root with `npm test -- --runInBand --runTestsByPath` followed by the paths in that slice.
Add the [work harness](../../internal/mapping/javaRdfWorkBounds.test.js), [manager lifecycle](../../internal/mapping/javaRdfManagerLifecycle.test.js), [manager work checks](../../internal/mapping/javaRdfManagerWork.test.js) and [transfer histories](../../internal/mapping/javaRdfAxiomTransfer.test.js) across shared changes.
Exercise [callback identity](../../internal/mapping/javaRdfCallbackIdentity.test.js), [restriction limits](../../internal/mapping/javaRdfRestrictions.test.js) and [rule storage](../../model/scopedSwrl.test.js) on affected paths.
Keep the six supplied-factory authored-minimum controls across both readers and transports.
Keep the deferred-root versioned-import regression in the storage roster.
Use the [original pre-review gates](2026-12-15-java-rdf-traversal-implementation-plan.md#mandatory-shift-left-pre-review-verification-gates) for the corresponding risks.
Use 32/64/128 for constant output.
Check both later counts against 4.5 times the initial count and calibrate every probe.
A zero from a missed probe is not evidence.
Keep one positive counter control per affected boundary on the same instrumented build.
Compare injected and ordinary executions on complete results before interpreting a trace.
Exercise 16,384 incoming rows, a collapsed list and the 4,096/8,192/16,384 wide controls where applicable.
Exercise every actual callback abort position with a fresh proxy and a sentinel on the next call.
Schedule a due cancellation on the final comparison and after the last callback as well.
Repeat uninterrupted to check the genuine error or exact published result.
Keep the wide input, proxy callback sweep, due-turn and no-turn cases.
Abort with the exact reason before any later dependent callback, publication or quota refusal.

Run the existing [public traversal comparison](../../util/owlapi-reference/run-java-traversal.mjs) and [seeded differential](../../util/owlapi-reference/java-traversal-differential.mjs) with the pinned JDK home, classpath file and new output directory.
Respect historical route distinctions, import authorizations and the actual campaign rosters.
Reuse valid receipts only for unchanged inputs, identities and covered paths.
Treat discrepancies as evidence to investigate, never as new expected values by default.

### Separate speed claims from diagnostic screening

Preselect the primary workload, controls, clock and resource envelope before each experiment.
Use Java-profile compatible loading for the targets.
Keep the same roots under unaffected modes for isolation.
Select controls for what could regress, including roots where a phase currently saves time.

| Candidate            | Primary discrimination                                                      | Controls and reason                                              |
| -------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 143 · Identity work  | MRO for named bodies, ICEO for large simple assertions                      | VBO for mixed annotations, repeated wide reifiers for lost reuse |
| 144 · Rule exclusion | VBO and CDNO for many reifiers with few rules                               | FOVT as another rule root, MRO without rules                     |
| 145 · Diagnostics    | ICEO for warning selection, MRO for effect sets                             | Positive punning fixtures and VBO for replacement                |
| 146 · Pending groups | VBO and MRO for narrow groups                                               | ADO, wide crowded buckets, deletion and growth                   |
| 147 · Combined       | The same targets plus UO Extended, Core, Reference Data and ISO/IEC 11179-3 | Small Gregorian, GoodRelations, full OntoViBe, Wine and GeoNames |

Use a focused work and timing screen before investing in a candidate.
Record the end of syntax, discovery, streaming, rule preparation, assertion handling, dispatch and publication.
For nested imports account for the per-document intervals once.
Use an unchanged control through the same public caller.
Avoid interpreting time spent by instrumentation, rendering or GC probes as a production gain.
A cutoff based on a single fixture, CPU reading or collection cannot settle the design.
The diagnostic combination lowered VBO warm time by 8.5–12.7% and MRO by 8.0–9.7%.
It included a broader assertion shortcut.
It does not establish a gain for an individual slice.
A lower heap peak alone does not establish faster operation.
A confirmed regression on a control cannot disappear into the median.
Isolate the offending choice, narrow it or leave it out.
Escalate only if preserving the goal requires a new trade-off.

For a **confirmed JS speedup**, use [DEC-003](2026-12-01-ontology-load-performance-and-benchmark-evidence.md#dec-003--balanced-blocks-one-planned-analysis-and-explicit-estimators) and the [maintained block analysis](../../util/owlapi-reference/comparison-blocks.mjs).
Use the packed direct-load route for one selected input, profile and mode at a time.
Do not pass `--js-performance-only` on this route.
Run and independently verify `--packed --balanced js-js --balanced-pilot` on the same baseline against itself.
Use its four balanced blocks to estimate variance before testing the candidate.
Keep the runner's pilot design and record its current defaults for minimum log effect (0.03) and maximum blocks (20).
These govern measurement resolution.
They are not a minimum business benefit.
Use manager-load time for this regression.
Record warm source-through-load time separately for the older cross-engine aim.
Freeze workload, metric, order, warmups, process count and effect resolution.
Specify the affordable block count and one analysis in advance.
Use the verified baseline pilot via `--packed --balanced js-js --pilot-attempt NAME` with the different installed candidate.
Keep the host and CPU policy aligned across run and verification.
Require the two-sided 95% paired log-ratio interval to have an upper bound below one after exponentiation.
The sign interval must not lie wholly above one.
Missing blocks, unsupported inputs or insufficient resolution leave that claim open.
Never repeat until favorable.
Keep the original result alongside any independently justified new study.
Stop a costlier optimization when the pilot cannot distinguish its benefit and it adds no architectural value.
Preserve correctness fixes even when their performance needs more work.
At integration compare fully validated output against the acceptance ledger before publishing any timing claim.
The source sweep supplies descriptive coverage only.
If packed inputs are unavailable, keep the source observations without upgrading their status.

### Campaign recipe

Recheck `.node-version` and `.java-version`, the lockfiles, runtime graph, candidate and source revisions, CPU and worker configuration.
The investigation ran Node 26.15.0 and Temurin 25.0.5.1+2.
Require the pinned Node and [Java selection](../development/java-toolchain.md) before relying on comparable results.
Prepare the same original SHA-256 FIDEO bytes even if a mirror changes.
Keep the exact release and tip manifests, fixture hashes and overrides with the receipts.
Prepare both builds under their own dependency identities, using the existing release worktree when still available.
Check Git selection and source cleanliness.
Do not switch a shared checkout under another user.

Use `npm run compare:java-js -- list --suite paired-corpus` to verify the roster before measuring.
Use the same CLI for `prepare`, `run` and `verify`.
Select `--suite paired-corpus --measure structure,behavior,performance --js-performance-only` with unique attempts and the matching fixture, Java and offline settings.
Use `--input` per root with its four configurations.
Include FOAF even though its historical pilot was already recorded.
Validate downloaded bytes before measurement.
A missing cache may be restored with an authorized, digest-identical seed.
Keep oracle preparation outside timed loads.
Block unmapped imports and record actual loader requests.

The default reservation failed.
The local diagnostic used a 2,304 MiB Windows Job, 1,536 MiB Node heap and 1,024 MiB Java heap.
Record `--memory-budget-mib 2304 --node-heap-mib 1536 --java-heap-mib 1024` for that diagnostic only.
Keep the memory guard active.
Stop or reschedule the affected measurement if the host cannot safely admit it.
Match those settings on both arms when reproducing it.
Use `--background-cpu-limit off` for current run and verification.
The historical release runner lacks that option.
Confirm its actual no-threshold behavior.
Record activity and CPU placement.
No CPU-based exclusions.
No claim of a reserved host.
Use the prepared catalogue in offline mode with its verified cache, Maven directory and selected JDK.
On an incomplete suite exit inspect the per-case result and verifier before retrying.
A refused load is an outcome.
Preserve its typed reason and avoid a needless rerun.
Use two warmups and five measured iterations plus three fresh cold processes per case.
Alternate first subject per root.
Confirm adverse or disputed outcomes in both orders.
Keep all attempts, automated verifier outputs and raw samples.

Of 356 prior pairs, 245 were comparable, 92 failed on both builds, three changed metadata and 16 lacked model proof.
Do not force these totals onto the corrected candidate.
Join by case ID across every root and both builds.
Check hashes, transport, effective settings, warm and cold counts, mapped imports and matching closure.
Require completed JS observations, matching model evidence, metadata and network expectations before ratios.
Keep distinct columns for JS-to-JS comparability and Java structural agreement.
For corrected models compare correctness first and disclose any change in required work.
Publish the frozen 84-root common comparison separately from any expanded cohort.
Do not allow a missing or previously blocked row to improve the denominator.

### Integration, checkpoints and recovery

Before signing, check `npm run verify:architecture`, `npm run format:check`, `npm run lint:js`, `npm run lint:json-identity`, `npm run test:boundary` and `npm run lint:package` with affected suites.
Verify material and rights facts using `node util/generate-third-party-material.mjs` and `node util/refresh-review-facts.mjs` without write options after any required generation.
Keep pending human review distinct from a correct digest.
Recheck provenance, package scope and source bytes against the signed candidate and its shipped graph.
Preserve independent test and rights evidence.
Record the actual digest of every reused input and any material change.
Keep local JS, matched Java, installed/hosted consumers and formal release readiness as distinct outcomes.

After acceptance and implementation authority, sign the accepted plan separately if still uncommitted.
Use only the installed committing-to-git skill's `commit create` with detailed per-file messages and verify the signature.
Follow the [standing cumulative review and evidence procedure](2026-12-15-java-rdf-traversal-implementation-plan.md#delivery-recovery-and-closure).
Each changed signed implementation checkpoint gets one ordinary native read-only GPT-6.3 Astra Max review.
Cover the full slice from the parent of its first commit.
Verify full reads and an explicit verdict.
Do not reuse expired review exceptions or rerun an unchanged or interrupted review.
Keep missing assurance visible.
Restore the full review base only at a new slice.
A correction cannot reset it.
Do not advance on an unresolved material finding, partial read or exit code alone.
No security or external review, push, environment change or release is authorized here.

The comparison maintainer freezes input identity, first divergence, model differences, warnings, work and timing.
Log active versus skipped observations.
Keep exact prior failures, applied fixes and known limitations with each result.
Preserve existing unaccepted and excluded behavior outside the scope.
A new difference requires its own explanation.
Hold promotion on a lost match, changed limit or abort, artifact drift, failed gate or unproved release route.
Preserve the last accepted checkpoint and every incomplete attempt.
After interruption, verify identities, completed case IDs, locks and ownership.
Resume missing work under fresh attempt names.
Revert an isolated optimization only by an authorized, reviewed correction that preserves later correctness fixes.
If rollback would lose annotations or persisted output has changed, hold rollout and forward-fix.
Do not use the intermediate marker-only checkpoint as a substitute for DEC-155.
The release maintainer verifies the actual shipped consumer and records any open qualification differences.
