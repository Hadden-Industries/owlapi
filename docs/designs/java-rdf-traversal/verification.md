# Acceptance cases for Java RDF traversal

[Design](design.md) · [Research and measurements](evidence.md)

**Use the public manager as the acceptance interface.**
Verify complete returned structures, manager effects and specific refusal conditions.
An internal trace can explain a discrepancy.
It cannot certify the returned ontology.

## Comparison protocol

1. Bind input bytes, base and document IRIs, syntax request and annotation settings.
   Include import documents, manager entry API and already registered ontologies.
   Check the [release classpath and runtime](evidence.md#what-was-measured) and [source binding](evidence.md#release-source-binding).
   Keep the measured JDK separate from the qualification pin.
   Record the actual parser and format chosen by Java.
   Use a fresh manager for each observation except a specified pre-registration or reuse test.
2. Run the released JVM with automatic format selection and the explicit syntax.
   Keep those observations separate.
   Repeat order-sensitive inputs in fresh JVMs and with fresh managers in one JVM.
   Record allocation events, returned parser, generated prefixes, earlier loads and any interleaved imports.
   Compare fresh starts separately from deliberately advanced counters.
   Change one condition at a time.
   Never use a JS profile as a stand-in for Java.
3. Exercise `OWLManager.createOWLOntologyManager({ behaviorProfileId: "java-owlapi-5.5.1" })` with omitted configuration, explicit compatible mode and `loadAnnotationAxioms: false`.
   Pair strings and seven-byte streams of identical UTF-8 bytes.
   Where supported vary syntax selection independently of the parsing mode.
   Check a single-byte split and a multibyte boundary as additional transport controls.
   Do not equate compatible mode with format detection.
4. Save ontology and version IRIs, document identity, resolved format, imports and closure membership.
   Distinguish annotations **on the ontology** from local axioms and their annotation groups.
   Save loader metadata, warnings and profile assessment separately.
   Record the event or failure phase, error fields, callback sequence, retained manager entries and retry result.
   Compare direct translator and manager routes on their shared observables.
5. Compare complete sets with exact literal lexical form, language and datatype, preserving ordered chains.
   Match blank identities by a per-document bijection consistent across **all** results.
   Never erase blank labels independently per axiom.
   Check header, source count and pending terms explicitly even when no logical axiom is emitted.
   Follow the [variability rule](design.md#decisions-for-review) only for demonstrated variable outcomes.
6. Verify the common pre-fix baseline, immediate parent and signed candidate on those same bytes.
   Distinguish a lost match from an earlier disagreement.
   Track new refusals, incorrect acceptances, caller-limit errors and route variation separately.
   Keep every accepted earlier case.
   A match on a different spelling, order or observation cannot substitute for the failed one.

### Generated differential tests

Use [fast-check](https://github.com/dubzzz/fast-check) directly in the existing Jest development harness.
Add it to development dependencies and update the lockfile only during the approved implementation.
Keep generators, JVM drivers and traces out of shipped code, runtime dependencies and browser consumers.
Use the [model-based testing API](https://fast-check.dev/docs/advanced/model-based-testing/) for stateful histories and ordinary generated properties for documents.
Give each run fresh state.
Do not implement a second Java interpreter in test code.

| Scope                   | Generator                                                                                                                                                                         | Independent check                                                                                                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capture and projection  | Ordered, typed RDF occurrences, sparse and dense repeats, graph IDs, exclusions, merges, Unicode and chunk boundaries                                                             | Compare against a simple array filtered in encounter order and a separate distinct graph. Verify counts, positions and release.                                               |
| Pending operations      | `fc.commands` and `fc.modelRun` for insert, overwrite, peek, remove-first, exact consume, nested visit, prune and reinsert                                                        | Model membership with small explicit lists and slot values. Compare order after each operation with a batch on real JDK collections and OWLAPI IRIs.                          |
| Typed construction      | Generate legal RDF fragments with stable identifiers and controlled sharing. Vary declaration order, list and reifier placement, duplicate location, dual roles and property use. | Compare the full public outcome with released Java for each input. A trace locates the first divergence.                                                                      |
| Transport and ownership | `fc.asyncProperty` for byte partitions of the same input and `fc.asyncModelRun` for bounded load, failure, cancellation, retry and reuse histories                                | Hold the parser route and admitted sequence fixed for transport comparisons. Check actual callbacks, budgets, imports and retained manager state against the public contract. |

**Make failures useful.**

1. Start with finite boundary tables and construct valid scenarios around them.
   Include J10's final hit, E6's prior axiom, J6's reversed replacement and the repeated declaration field.
   Require detection on historical failures or deliberately incorrect test doubles, with passing neighbours.
   A known case hard-coded into a generator alone does not demonstrate discovery.
2. Run bounded deterministic properties routinely with recorded seeds, sizes and run counts.
   Batch the costlier Java comparisons in a bounded qualification campaign.
   Use fresh JVMs where allocation history matters.
   Keep CPU, time, memory and launch budgets explicit.
   Exhaustion is inconclusive.
   Keep fixtures local and use controlled import resolvers.
3. Shrink the originating sequence or typed document while preserving the failing preconditions.
   For **each changed input**, obtain a fresh reference or an exact cached observation under the same protocol.
   Never assume permutation, deduplication, renaming or blank-node relabelling leaves Java dispatch invariant.
   A new variant on a variable route needs its own fresh and repeated observations.
   Keep the original failure if reduction changes the cause or loses the evidence.
4. Save the tool and generator versions, seed, path and command `replayPath` when applicable.
   Retain minimized bytes, import closure, route, settings and the first differing event.
   Promote each confirmed root cause to a small named public regression with an adjacent passing control.
   Preserve the full original reproducer and distinguish repeated manifestations from new defects.
   Replay must work independently of future generator versions.

These checks supplement the fixed matrix, resource probes and signed cumulative reviews.
A passing random sample cannot change a reference result, waive an unresolved comparison or replace a required verdict.

## Fixture notation

Each example is a fresh document.
Use `urn:roles:document` for the document IRI unless an import case overrides it.
Use these exact prefix lines in the byte-sensitive examples in [the evidence](evidence.md#how-to-reproduce-the-variable-cases).

```turtle
@prefix : <urn:roles:> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
```

Local names below use the default prefix.
Keep spelling, case, authored order, explicit declarations and named versus anonymous terms.
Named q and Q differ.
Adding a header, sorting rows or renaming an apparently unrelated owner can change a Java traversal.
Use reformatted examples as reconstructions unless their original input digest matches.

### Original grouped discrepancy

```turtle
owl:onProperty a owl:ObjectProperty .
owl:someValuesFrom a owl:ObjectProperty .
:i a owl:Class .
:j a rdfs:Datatype .
:p a owl:DatatypeProperty .
:spa owl:onProperty :p; owl:someValuesFrom :a .
:q rdfs:domain :a .
:sqt owl:onProperty :q,:t; owl:someValuesFrom :i .
:sqa owl:onProperty :q; owl:someValuesFrom :a .
:q a owl:FunctionalProperty .
```

Run it with and without `:szi owl:onProperty :z; owl:someValuesFrom :i .` appended.
Reverse the body statements, including the declarations, while retaining order within each statement.
Two bodies × two orders × two configurations × two source forms give 16 required observations.

- Require exactly the five declared entities and `AnnotationPropertyDomain(q a)`.
  Keep `q rdf:type owl:FunctionalProperty` as the sole unparsed statement.
  No synthetic declaration, functional winner or assertion over the two reserved predicates.
- Check 14 and 16 source occurrences respectively.
  Preserve warning identity and metadata when warning collection is disabled.
  With annotation axioms disabled, consume the domain, omit its axiom and retain only the pending type.
- **Class-first neighbor** — immediately after the class declaration insert `:r rdfs:range xsd:string, :i .` and change the grouped slot to `:t,:q`.
  Expect eight axioms, adding a data range on r over string and an object range on r over i.
  Keep the annotation domain and the same unparsed type.
  The current JS reader incorrectly supplies data q.
- Do not use the group's result as a parser-wide preference.
  Removing the reserved-predicate declarations subtracts declarations only.
  A genuine ordinary predicate assertion remains an assertion.
  A declared or imported logical q supplies its actual role.
  The fully declared control must retain eleven axioms, including four object existentials.
  The returned ontology must pass the OWL 2 DL check.

### Reusable variations

In the table below the following abbreviations stand for these exact shapes.
Use fresh bracketed nodes per occurrence unless sharing is the point of the case.

| Name           | Turtle fragment                                                                                                                                                                                    |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Some(q,D)      | `:C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :D ] .` Replace D with the stated filler, including prefixed built-ins.                                             |
| Min(q)         | `:C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:minCardinality 1 ] .` Also test `"1"^^xsd:nonNegativeInteger`.                                                                     |
| Slot(q,D)      | `:s owl:onProperty :q; owl:someValuesFrom :D .` The subject is a named resource.                                                                                                                   |
| Chain(z,q,p)   | `:z owl:propertyChainAxiom (:q :p) .`                                                                                                                                                              |
| List(z,r,q)    | `:z a owl:AllDisjointProperties; owl:members (:r :q) .`                                                                                                                                            |
| Reify(a,s,p,o) | `:a a owl:Axiom; owl:annotatedSource :s; owl:annotatedProperty :p; owl:annotatedTarget :o; rdfs:label "hi" .` Substitute the actual predicate and term kinds. Omit the label only where specified. |

## Matrix of outstanding Java observations

The 31 Java comments on `04c74ee3` share twelve decisions.
E identifies the exact patch, J the Java range, R the runtime range and C the full cumulative range.
These are trace labels for the inputs below.
No separate review document is needed to interpret them.
Each row describes the required result or the precise uncertainty to resolve.

| ID             | Input or controlled change                                                                                                                                                                                                                                                                                                                                                                            | Required observation and first decisive event                                                                                                                                                                                                                                                                                                    |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| E1             | On q use a qualified minimum of 1 over `owl:onDataRange xsd:string`, then Some(q,xsd:string), then the corresponding `owl:allValuesFrom`. Use three distinct bracketed restrictions without explicit type triples.                                                                                                                                                                                    | Three data restrictions, zero leftovers. The universal reader must see the supported role after the earlier constructors.                                                                                                                                                                                                                        |
| E2, J1, R1, C1 | `:q rdfs:range :A .` then Some(q,xsd:string) and Min(q). Also use range i and a distinct subclass B for the minimum, or range C declared a class and the typed cardinality. Replace the first restriction with Slot(q,xsd:string) under a declared object q.                                                                                                                                          | Data existential where present, **object** minimum and no lost property-depth check. Compare with the data-only control without independent object support. Test the direct minimum and one nested in `owl:complementOf`.                                                                                                                        |
| E3, E10, E11   | Pre-register root and leaf. Use `:D owl:equivalentClass xsd:string .`, Slot(q,D), then `:root a owl:Ontology; owl:imports :leaf; :q :root, :leaf .`. Separately declare data q, use Some(q,xsd:string) and `:root a owl:Ontology; :q :x; rdfs:label "hi" .` with annotation axioms off. Finally use `rdfs:subClassOf` as the declared data predicate, existential property and header predicate to x. | E3 loads an anonymous ontology with the datatype definition and two ontology annotations, leaving existing registrations intact. E10 keeps only the label on the ontology. E11 preserves the structural subclass of x. Header candidate filtering and publication must consult the same eligible payload.                                        |
| E4, J2, R3, C2 | `:r rdfs:range xsd:string, owl:Thing . :q a owl:ObjectProperty, owl:FunctionalProperty .` then Some(q,owl:Thing). Replace Thing with A declared a class before the ranges. Also try `:D a owl:Class, rdfs:Datatype . :U owl:equivalentClass :D .` then Some(q,U). Run the class-first grouped neighbor.                                                                                               | Five axioms for Thing, six for A. Only functional object q. In the dual case retain both declarations, class equivalence and object existential. A known class wins the applicable inference branch before a datatype transfer.                                                                                                                  |
| E5, J4         | `:q a owl:DatatypeProperty . :D rdfs:range xsd:string .` then Some(q,D). Reverse the first two statements and rename D to A for J4.                                                                                                                                                                                                                                                                   | Data restriction with the inferred filler, plus data range and q declaration. Keep the actual evidence for D or A when classifying the filler.                                                                                                                                                                                                   |
| E6, J7, R6, C9 | Functional q and Chain(h,q,p) with a reifier of the type. Run both orders with and without a prior class declaration. Separate the [labelled and unlabelled controls](evidence.md#reification-header-and-typing-probes).                                                                                                                                                                              | With no payload an unresolved direct type can retry after the chain. For the measured labelled input with no prior axiom, require the missing-last-axiom refusal before ordinary dispatch. With class C first, retain the declaration, chain and unlabelled functional object q. Check the last addition at the actual visit for every ordering. |
| E7, J8         | Run both [reifier permutations](evidence.md#how-to-reproduce-the-variable-cases). For J8 declare object r, data q and functional q. Reify q's functional declaration on named a with the label. Add List(m,r,q).                                                                                                                                                                                      | Record E7 by parser route. J8 gives four axioms, including annotated functional data q and object disjointness. A later list must not backdate an object role into the earlier successful dispatch.                                                                                                                                              |
| E8, J9, C10    | Run the overlapping lists with the exact authored labels. Separately run [generated owners](evidence.md#generated-nodes-on-explicit-routes) in both syntaxes. For J9 declare object r, then List(z,r,q) and List(h,q,s).                                                                                                                                                                              | The labelled explicit Turtle E8 control is mixed. Generated owners can vary even on explicit routes. Compare automatic selection separately. J9 requires object disjointness of r and q and data disjointness of q and s.                                                                                                                        |
| E9, J5, R4, C8 | Declare object a. Put `:q owl:sameAs :p .` or `owl:differentFrom` before Chain(a,q,p), then q's string range and functional type. Separately put `:a a owl:TransitiveProperty .` or `:a owl:sameAs :b .` before functional q and Chain(a,q,p).                                                                                                                                                        | In the first pair q is functional data only. In the second pair retain functional object q. Streamed statements cannot claim the first pending position of a colliding subject.                                                                                                                                                                  |
| J3             | Declare `owl:onClass` as both object and data property. Assert `:s owl:onClass :a .` and reify it with a label. Repeat with `owl:onDataRange`.                                                                                                                                                                                                                                                        | Both declarations and an annotated object assertion. Ordinary unclaimed operands stay suppressed. Recheck all five slot predicates, including the other three reified controls.                                                                                                                                                                  |
| J6             | Chain(z,q,p) with `owl:annotatedTarget (:q :p)` on a separate list head, a label on the reifier and functional q.                                                                                                                                                                                                                                                                                     | One annotated chain and functional object q. The earlier nested dispatch can translate the detached target. Suppress the equal unannotated structural result at completion.                                                                                                                                                                      |
| J10, R5        | [Thirteen pending subjects](evidence.md#one-duplicate-changes-a-logical-axiom). Repeat a range, its immediately preceding occurrence or the functional type. Use both C and i as the range target.                                                                                                                                                                                                    | Thirteen axioms with functional object q and no pending type. Without the repeated lookup, twelve axioms and one pending type. Check attempted lookups independently of unique triples.                                                                                                                                                          |

## Earlier controls that remain binding

Use [the 90-case compatibility suite](../../../model/rdfJavaRestrictionCompatibility.test.js) as the starting point.
Keep the earlier controls even when a new counterexample changes the design.
Separate a known limitation from a license to change behavior.

| Family                     | Required neighboring controls                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain and functional      | No role, annotation only, declared object, declared data, both logical roles, inverse and asymmetric evidence, object and data ranges, a class range on a data property, an anonymous datatype range, named datatype used as a domain. A domain alone cannot establish functional object. Retain the applicable object-first domain and independent functional readings.                                  |
| Streaming sequence         | Last resource occupies the property slot. Check A, B, A and A, A. Try declaration before and after the link, `onDataRange` before an existential, literal `hasValue`, an unrelated range, an equivalent-class datatype and `rdf:type` as data, annotation and functional predicate. Inspect both directions of a subproperty and the unknown-superproperty fallback.                                      |
| Assertions and expressions | Keep ordinary resource and literal assertions. Test named class references, anonymous restrictions, shared fillers, cardinalities, inverse expressions, repeated subclasses, mixed property roles, dual class/datatype terms, disjoint uses and a chain sharing the IRI. Preserve the Java object translator's precedence where applicable.                                                               |
| Annotations                | Distinguish payload on an axiom, assertion or ontology from ignored output. Check empty, detached, exact and ambiguous targets, actual consumption and the inverse pass. Missing or ambiguous subclass copies stay visible. For a named superproperty, one to three equal named chains must keep distinct labelled variants and leave unrelated copies visible.                                           |
| Imports                    | Live and already managed, before and after the local use, cyclic and diamond, one later import reachable only back through the root, missing documents, rejected access, candidate identity collision and a failed root after a completed import. Bind the manager entry API and compare the actual closure seen at each edge. Assert document counts, imports, callbacks, IDs, retained state and retry. |
| Other profiles             | Both preserve modes and normative compatible handling retain their own grouped assertions and refusals. Check strict behavior separately. Existing preserve defects cannot be fixed by changing the Java comparator or suppressing witnesses.                                                                                                                                                             |

### Regression accounting

The signed Java candidate matched the 426 reads of the second review group and 270 reads of the first.
These represent 71 and 45 inputs respectively, each in two forms and three configurations.
The broader comparison agreed on 169 of 180 observations, including all 28 matches from the common pre-fix edition.
Its separate 90 isolation checks retained the earlier results.
Inputs can overlap across sets.
These numbers must never be added as distinct coverage or treated as a clean verdict.

Eleven older differences remain.
Six concern subproperties, four concern equivalences and one concerns an anonymous domain.
Preserve the observations individually.
Examples include reversed chain owners and an undeclared subproperty on either side of an anchored range.
Also retain the domain-equivalence chain, single-link sibling control and anonymous complement domain.
Reclassify an older difference as newly blocking if an earlier match or caller guarantee is lost.
No prior receipt approves a new discrepancy.

The signed candidate passed 21,053 tests in 417 suites.
Its Java-enabled follow-up covered 24 of 26 original skips.
The platform, attestation and adverse review findings remain open despite the passing suite.
These historical results predate the proposed module.

## Invariants to prove before replacing the reader

### Occurrences and scheduling

| Probe                                                                                  | Required evidence                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Adjacent and interleaved repeats, literal duplicates, slot overwrites, non-ASCII names | Compare all emitted occurrence coordinates and term identities, including repeats of `rdf:type`. The unique graph stays unchanged. Test a chunk boundary inside a multibyte term.                                                                                                                                                                                                                                                                  |
| Default, selected named and merged graphs                                              | Interleave subjects in each named graph. Include an excluded earlier duplicate, two named graphs with the same triple and an unrelated default graph. Check selected order, collapsed membership, original count and source location after release of the original graph. Require zero repeat storage for duplicate-free selections.                                                                                                               |
| Parser differences                                                                     | Compare Java and JS allocation and callback traces for `([ :p :o ])`, `(( :a ))`, empty lists, RDF/XML collection links, nested resources, resource attributes, prefixed names and XML literals. Check list type, first, rest, enclosing link and reification order. Separate admitted markers, comparison-only markers, original counts and limit charges. Check maintained providers and record unavailable JSON-LD history.                     |
| Pending operations                                                                     | Compare retained map identities and order after insertion, repeat, second predicate, first removal, exact deletion and reinsertion. Contrast removing the last literal via first read then an exact miss with directly consuming that literal. Only the former retains the empty subject. Compare resource pruning. For each of the five slots insert A then B and probe A with and without consumption. Presence sees B and consumption clears B. |
| Capacity and collision                                                                 | Exercise 11, 12, 13 and 14 unique entries, then 24, 25 and 26, with a final hit and a final miss. Cover one large subject with many predicates and many subjects. Repeat with streamed-only padding, a colliding label, split buckets, tree conversion and deletion. Separately compare zero-capacity SWRL and header sets, copied candidates, filtering of the first IRI and at least two survivors.                                              |
| Nested snapshots                                                                       | Remove a later subject's final predicate before its visit, remove a value after its predicate was copied, and reinsert the same key with a fresh child. A detached child and a new child must never be conflated. Compare actual callback sequence and pending store.                                                                                                                                                                              |
| Blank terms and aliases                                                                | Verify authored and generated keys on native Turtle, RDF/XML and Rio, including `genid`, already shared labels, ordinary named heads, repeated labels across documents and generated list cells. Compare one-string and two-part IRI construction, UTF-16 hashes and bucket placement. Test aliases as predicate, object, subject and literal datatype.                                                                                            |
| Reification and lists                                                                  | Compare first-member peek, destructive resource-first, non-destructive literal-first, rest consumption, repeated disjoint owners and shared versus detached heads. Reuse a head across translator kinds. Require no repeated typing effect on an actual cache hit. Move the reifier before and after the base. Separate a pending retry from a duplicate dispatch of a consumed base.                                                              |

### Handler and manager controls

- Compare eager `allValuesFrom` with `someValuesFrom` over the same declared object property and string filler.
  Vary missing, earlier or later properties, named versus cached anonymous fillers and the restriction marker.
  Test a later slot overwrite and a property role on the restriction itself.
  Trace evidence, operand consumption, cache identity and the switch to end-of-input datatype matching.
- Permute annotated source, property and target for each supported declaration kind.
  Start with a completed trio without an axiom marker.
  Vary repetition of the final field, marker arrival and a non-entity target.
  Check the declaration's first effective visit and what the next restriction can see.
- Reify dual-role equivalence, pairwise disjointness and functional typing.
  Assert respectively that both, only data and only object carry the payload.
  Verify the final addition independently of which result carries the label.
  Repeat with a duplicate, a suppressed annotation axiom and an earlier unrelated annotated result.
  For a declining labelled reifier check both the removal key and whether a base actually existed.
  Compare resource and literal dispatch.
- Pre-register root and leaf for E3.
  Verify no provisional ID collision, no lost registration and no failure before the final candidate filter.
  Keep Brick, a genuine final collision, a surviving first candidate and an empty candidate set as controls.
  Retain the released vocabulary spelling.
  Exercise normalized import predicates and imports whose subject is itself filtered.
- Compare direct translation with supplied declarations and manager reconstruction without imports.
  Test signature activation at a real import separately.
  Exercise the [cycle entry cases](evidence.md#manager-entry-and-cycles), a registered target and a diamond.
  Include a back edge with distinct document and ontology IRIs.
  Vary pre-import and post-import declarations and the number of generated nodes in the imported closure.
  Trace actual allocation offsets, lookup, retries, visible members and publication.
  Neither a global preseed nor a blanket prefix snapshot establishes parity.

### Limits, failure and ownership

- Test `maxExpressionDepth` at 0 and 1 on direct named operands and at 1 and 2 inside a complement.
  The failing resource is `maxExpressionDepth` with observed depth 1 or 2 respectively.
  Cover both dual fillers and object minimum cardinalities.
  Repeat a cached expression from a deeper position.
  An accepted control must still produce its expected structure.
- Use `maxAxioms` at 5 on the Thing case, 6 on the declared A case, 4 on J8 and 2 on J6.
  Require the exact expected structures at the limit and resource refusal one lower.
  Trace the family count after a base followed by replacement and after a removal obligation followed by the base.
  Check duplicates, two distinct annotation sets and an unsuppressed base.
  Include unrelated last-axiom removal and a second unannotated output.
  Verify the running total against an independent surviving-set calculation on small histories.
  Check the earliest justified refusal and callback order on the owned buffer and foreign factory.
- Test annotation depth, lists, blank nodes, statements and configured literal limits.
  Check deadline expiration and exact abort reason at replay, growth, extraction and completion.
  Include a large duplicate run with no new axioms.
  The due-timer probe must observe progress before the load finishes.
  Use a controlled work clock and the actual adapter.
- Check parser retry eligibility for preparation failures.
  Reconstruction failure must not trigger another syntax attempt.
  Check for duplicate callbacks and invalid registration after an ID collision.
  Verify cleanup on abort and successful manager reuse.
  Manager-owned buffers transfer only once.
  Foreign factories retain their existing construction and validation behavior.
- Keep `getUnparsedTriples()` complete and immutable even with `collectWarnings: false`.
  Compare graph-policy warnings separately.
  Verify normalized predicates and resource objects in residuals.
  Compare diagnostics with the original terms and first selected source positions.
  Test a supported DAML or intermediate OWL alias alongside the canonical spelling and `owl:valuesFrom`.
  Preserve subjects and literal datatype IRIs.
  Check strict and preserve isolation independently.
  Reject accidental reuse of one parse's scope, counters, IDs or cached members in a second load.

### Work and integration

Compare models before costs.
Double input widths for distinct, early-repeat, all-duplicate, collision-heavy and shared-list cases.
Include an early repeat followed by a long unique run and sparse-to-dense transitions across block boundaries.
Vary selected and merged projections, reified chains and imported fan-out.
Count occurrence bytes, block slack, remap peak, retained literal subjects and candidate copies.
Separate the CP2 discovery scan from CP3 and require zero deferred sweeps during discovery.
Count source visits, lookup attempts, bucket moves, allocated capacity, snapshots and executed handlers.
Count list items, structural comparisons, emitted values, cancellation checks and maximum pending state.
Report peak heap, working set and post-release retention separately.
Require no new repeated full-graph walk per consumer and no retained copy of every quad.
Reject a design that is linear only when duplicates and conflicting roles are absent.

Repeat the eight [pinned workload bindings](../../performance/ontology-benchmark-fixtures.json) using the existing [comparison fixtures](../../../util/owlapi-reference/comparison-fixtures.json) where appropriate.
Preserve covers the OntoViBe module, MUTO, SKOS and GoodRelations.
Compatible covers SOSA, full OntoViBe with its authorized local import, Wine and GeoNames.
The design-stage check on the three signed Java checkpoints and common base covered both profiles.
Ontology and closure digests, formats and pending counts agreed on this small roster.
These workloads did not exercise the majority of the disputed cases.

Use the [signed comparison rules](../../plans/2026-12-13-preserve-role-publication.md) for controlled timing and replay.
Keep trials separate from measurements and use both starting orders.
Retain the 20% confirmation trigger for each wall or heap median, busy-host distinction and original work ceilings.
Keep the 60,230 historical loads, 9,728 explicit choices and 7,508 smaller comparisons.
Retain the 5,184 opposite-form checks and independent 64-link work controls.
Preserve-mode headroom is a regression check only.
Earlier busy-host measurements at `d9de07e9` were inconclusive.

## How to verify and stop

Start with characterization through the existing public test harness.
A focused selection from the repository root is shown below.
Add the new case owners and any additional affected suites when an implementation exists.

```powershell
npm test -- --runInBand --runTestsByPath `
  model/rdfJavaRestrictionCompatibility.test.js `
  model/rdfConsumerCompatibility.test.js `
  internal/mapping/rdfToOwlTranslator.axioms.test.js `
  internal/mapping/rdfToOwlTranslator.resource.test.js `
  internal/mapping/rdfReadView.test.js `
  internal/rdfjs/compactRdfGraph.test.js `
  io/rdfParserMetaData.test.js
```

Add an independent development observer for the first divergent event.
Record the input digest, route, ordinal, map lookup and capacity, phase and handler.
Include premises, mutations, consumed statement identities, reifier owner, output and failure.
Compare the instrumented reader with the unmodified public reader before using trace evidence.
Do not retain source payloads in shipped telemetry.

Require dispositions for every prior and new claim, correct public observations and passing resource and work gates.
Check the packed file list, provenance, rights digests, exact phase coverage and architecture.
Verify the browser provider projection and manager behaviour.
Ensure the test harness and fast-check remain outside the shipped graph.
Retain existing browser pins unless the approved provider projection itself changes.
Stop on an unexplained lost success, a new limit outcome, an insensitive comparison or a repeated order failure.
Reduce the graph, retain the first wrong visit and reconsider the shared decision before another production change.

For a later authorized implementation, preserve signed checkpoints and review the same candidate under each scope.
Require a complete diff read and an explicit ordinary verdict, including follow-up ranges from the original base.

| Ordinary review        | Starting point                             |
| ---------------------- | ------------------------------------------ |
| Exact checkpoint       | Full signed candidate commit               |
| Whole Java slice       | `d9de07e995d2baf95f66bfa52878f385d5366176` |
| Runtime slice          | `01b381ffa77419ed4d8cc1de92855cca984c2276` |
| Full cumulative change | `ae7ea1055fcaea2e1eb1e49573b131c5a797e2d6` |

The preserve findings remain separate and unresolved.
They involve grouping, imports, range and domain priority, opposition and duplicate-family work.
A Java-only comparison cannot close them.
No release or publication decision follows from this design.
