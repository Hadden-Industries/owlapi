# Acceptance cases for Java RDF traversal

[Design](design.md) · [Research and measurements](evidence.md)

**Use the public manager as the acceptance interface.**
Verify complete returned structures, manager effects and specific refusal conditions.
An internal trace can explain a discrepancy.
It cannot certify the returned ontology.

## Comparison protocol

1. Bind input bytes, base and document IRIs, syntax request and annotation settings.
   Include import documents and already registered ontologies.
   Check the [release classpath and runtime](evidence.md#what-was-measured).
   Record the actual parser and format chosen by Java.
   Use a fresh manager for each observation except a specified pre-registration or reuse test.
2. Run the released JVM with automatic format selection and the explicit syntax.
   Keep those observations separate.
   Repeat order-sensitive inputs in fresh JVMs and with fresh managers in one JVM.
   Compare one change at a time.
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

| ID             | Input or controlled change                                                                                                                                                                                                                                                                                                                                                                            | Required observation and first decisive event                                                                                                                                                                                                                                                             |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1             | On q use a qualified minimum of 1 over `owl:onDataRange xsd:string`, then Some(q,xsd:string), then the corresponding `owl:allValuesFrom`. Use three distinct bracketed restrictions without explicit type triples.                                                                                                                                                                                    | Three data restrictions, zero leftovers. The universal reader must see the supported role after the earlier constructors.                                                                                                                                                                                 |
| E2, J1, R1, C1 | `:q rdfs:range :A .` then Some(q,xsd:string) and Min(q). Also use range i and a distinct subclass B for the minimum, or range C declared a class and the typed cardinality. Replace the first restriction with Slot(q,xsd:string) under a declared object q.                                                                                                                                          | Data existential where present, **object** minimum and no lost property-depth check. Compare with the data-only control without independent object support. Test the direct minimum and one nested in `owl:complementOf`.                                                                                 |
| E3, E10, E11   | Pre-register root and leaf. Use `:D owl:equivalentClass xsd:string .`, Slot(q,D), then `:root a owl:Ontology; owl:imports :leaf; :q :root, :leaf .`. Separately declare data q, use Some(q,xsd:string) and `:root a owl:Ontology; :q :x; rdfs:label "hi" .` with annotation axioms off. Finally use `rdfs:subClassOf` as the declared data predicate, existential property and header predicate to x. | E3 loads an anonymous ontology with the datatype definition and two ontology annotations, leaving existing registrations intact. E10 keeps only the label on the ontology. E11 preserves the structural subclass of x. Header candidate filtering and publication must consult the same eligible payload. |
| E4, J2, R3, C2 | `:r rdfs:range xsd:string, owl:Thing . :q a owl:ObjectProperty, owl:FunctionalProperty .` then Some(q,owl:Thing). Replace Thing with A declared a class before the ranges. Also try `:D a owl:Class, rdfs:Datatype . :U owl:equivalentClass :D .` then Some(q,U). Run the class-first grouped neighbor.                                                                                               | Five axioms for Thing, six for A. Only functional object q. In the dual case retain both declarations, class equivalence and object existential. A known class wins the applicable inference branch before a datatype transfer.                                                                           |
| E5, J4         | `:q a owl:DatatypeProperty . :D rdfs:range xsd:string .` then Some(q,D). Reverse the first two statements and rename D to A for J4.                                                                                                                                                                                                                                                                   | Data restriction with the inferred filler, plus data range and q declaration. Keep the actual evidence for D or A when classifying the filler.                                                                                                                                                            |
| E6, J7, R6, C9 | Functional q and Chain(h,q,p) with a reifier of the type and no payload. Run both orders of chain and type, with and without an extra class declaration. Add a label on the reifier as a separate case.                                                                                                                                                                                               | A previously unresolved base can succeed in ordinary dispatch. Keep the chain and functional object q. A payload cleared by the unsuccessful reifier must not migrate to that later axiom.                                                                                                                |
| E7, J8         | Run both [reifier permutations](evidence.md#how-to-reproduce-the-variable-cases). For J8 declare object r, data q and functional q. Reify q's functional declaration on named a with the label. Add List(m,r,q).                                                                                                                                                                                      | Record E7 by parser route. J8 gives four axioms, including annotated functional data q and object disjointness. A later list must not backdate an object role into the earlier successful dispatch.                                                                                                       |
| E8, J9, C10    | Run the overlapping anonymous lists in the evidence. For J9 declare object r, then List(z,r,q) and List(h,q,s).                                                                                                                                                                                                                                                                                       | Explicit Turtle produces mixed object and data disjointness on E8. J9 requires object disjointness of r and q and data disjointness of q and s. Record variable automatic E8 independently.                                                                                                               |
| E9, J5, R4, C8 | Declare object a. Put `:q owl:sameAs :p .` or `owl:differentFrom` before Chain(a,q,p), then q's string range and functional type. Separately put `:a a owl:TransitiveProperty .` or `:a owl:sameAs :b .` before functional q and Chain(a,q,p).                                                                                                                                                        | In the first pair q is functional data only. In the second pair retain functional object q. Streamed statements cannot claim the first pending position of a colliding subject.                                                                                                                           |
| J3             | Declare `owl:onClass` as both object and data property. Assert `:s owl:onClass :a .` and reify it with a label. Repeat with `owl:onDataRange`.                                                                                                                                                                                                                                                        | Both declarations and an annotated object assertion. Ordinary unclaimed operands stay suppressed. Recheck all five slot predicates, including the other three reified controls.                                                                                                                           |
| J6             | Chain(z,q,p) with `owl:annotatedTarget (:q :p)` on a separate list head, a label on the reifier and functional q.                                                                                                                                                                                                                                                                                     | One annotated chain and functional object q. The earlier nested dispatch can translate the detached target. Suppress the equal unannotated structural result at completion.                                                                                                                               |
| J10, R5        | [Thirteen pending subjects](evidence.md#one-duplicate-changes-a-logical-axiom). Repeat a range, its immediately preceding occurrence or the functional type. Use both C and i as the range target.                                                                                                                                                                                                    | Thirteen axioms with functional object q and no pending type. Without the repeated lookup, twelve axioms and one pending type. Check attempted lookups independently of unique triples.                                                                                                                   |

## Earlier controls that remain binding

Use [the 90-case compatibility suite](../../../model/rdfJavaRestrictionCompatibility.test.js) as the starting point.
Keep the earlier controls even when a new counterexample changes the design.
Separate a known limitation from a license to change behavior.

| Family                     | Required neighboring controls                                                                                                                                                                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Domain and functional      | No role, annotation only, declared object, declared data, both logical roles, inverse and asymmetric evidence, object and data ranges, a class range on a data property, an anonymous datatype range, named datatype used as a domain. A domain alone cannot establish functional object. Retain the applicable object-first domain and independent functional readings. |
| Streaming sequence         | Last resource occupies the property slot. Check A, B, A and A, A. Try declaration before and after the link, `onDataRange` before an existential, literal `hasValue`, an unrelated range, an equivalent-class datatype and `rdf:type` as data, annotation and functional predicate. Inspect both directions of a subproperty and the unknown-superproperty fallback.     |
| Assertions and expressions | Keep ordinary resource and literal assertions. Test named class references, anonymous restrictions, shared fillers, cardinalities, inverse expressions, repeated subclasses, mixed property roles, dual class/datatype terms, disjoint uses and a chain sharing the IRI. Preserve the Java object translator's precedence where applicable.                              |
| Annotations                | Distinguish payload on a logical axiom, annotation assertion, ontology annotation and ignored annotation output. Check empty, detached, exact and ambiguous targets, two separate annotated variants, actual consumption of an unresolved reifier and the inverse pass. A missing or ambiguous detached subclass target stays visible under the documented policy.       |
| Imports                    | Live and already managed, before and after the local use, cyclic and diamond, one later import reachable only back through the root, missing documents, rejected access, candidate identity collision and a failed root after a completed import. Assert document counts, imports, callbacks, IDs, retained state and retry.                                             |
| Other profiles             | Both preserve modes and normative compatible handling retain their own grouped assertions and refusals. Check strict behavior separately. Existing preserve defects cannot be fixed by changing the Java comparator or suppressing witnesses.                                                                                                                            |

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

| Probe                                                                                  | Required evidence                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Adjacent and interleaved repeats, literal duplicates, slot overwrites, non-ASCII names | Compare all emitted occurrence coordinates and term identities, including repeats of `rdf:type`. The unique graph stays unchanged. Test a chunk boundary inside a multibyte term.                                                                                                                      |
| Default, selected named and merged graphs                                              | Project an excluded row, an earlier excluded duplicate, two named graphs with the same triple and an unrelated default graph. Check exact selected event order, collapsed membership, original count and source location. Release the original graph and repeat the read.                              |
| Parser differences                                                                     | Compare the JVM callback order with the adapter view for Turtle lists, nested blank nodes, prefixed names, RDF/XML nested resources, resource attributes and XML literals. Include the maintained comparison providers. Treat any unavailable JSON-LD input history as a distinct provider limitation. |
| Pending operations                                                                     | Log first insertion, same-value repeat, second predicate, first-object consumption, exact deletion, empty child pruning and re-insertion. Compare map and value order after each operation with the real JDK collection.                                                                               |
| Capacity and collision                                                                 | Exercise 11, 12, 13 and 14 unique entries, then 24, 25 and 26, with a final hit and a final miss. Cover one large subject with many predicates as well as many subjects. Repeat with streamed-only padding, a colliding label, split buckets, tree conversion and deletion.                            |
| Nested snapshots                                                                       | Remove a later subject's final predicate before its visit, remove a value after its predicate was copied, and reinsert the same key with a fresh child. A detached child and a new child must never be conflated. Compare actual callback sequence and pending store.                                  |
| Blank terms and aliases                                                                | Verify supplied labels, generated labels, equal labels in different documents, shared lists, alias/canonical predicates sharing one private key and literal datatypes that must retain original identity. Vary preceding JVM loads and distinguish generated-key effects from genuine changes in RDF.  |
| Reification and lists                                                                  | Compare first-member peek, destructive resource-first, literal-first, rest, shared head and repeated disjoint owners. Move the reifier before and after the base. Separate an actual unresolved retry from a duplicate dispatch of a consumed base.                                                    |

### Limits, failure and ownership

- Test `maxExpressionDepth` at 0 and 1 on direct named operands and at 1 and 2 inside a complement.
  The failing resource is `maxExpressionDepth` with observed depth 1 or 2 respectively.
  Cover both dual fillers and object minimum cardinalities.
  Repeat a cached expression from a deeper position.
  An accepted control must still produce its expected structure.
- Use `maxAxioms` at 5 on the Thing case, 6 on the declared A case and 4 on J8.
  Require success at the exact limit and resource refusal one lower.
  Check duplicate, replacement, two-annotation and pending-removal cases on the owned buffer and foreign factory.
  No transient extra role may consume a final slot.
  A refusal must not move to a later publication phase.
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
  Verify source positions belong to the correct document.
  Reject accidental reuse of one parse's scope, counters, IDs or cached members in a second load.

### Work and integration

Compare models before costs.
Double input widths for distinct, early-repeat, all-duplicate, collision-heavy and shared-list cases.
Include reified chains and imported fan-out.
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
Keep package, browser, manager and architecture checks current.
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
