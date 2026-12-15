# Java-compatible RDF traversal

**Proposed design · 15 December 2026 · Awaiting review**

**Give one document-local interpreter ownership of Java handler order, evidence and consumption.**
Keep the compact RDF graph for lookup.
Preserve the sequence of accepted statement occurrences alongside it.
Use only the evidence visible at each visit.
Apply the typed operation's effects before selecting the next one.
The manager continues to own imports and publication.

This design retains the broader Java expectations selected by the owner.
It supersedes the idea of settling the grouped example in isolation.
It proposes no new behavior profile, public option, runtime JVM or package dependency.
No implementation or change of expected results is authorized by this document.

[Evidence and reuse research](evidence.md) · [Acceptance cases and verification](verification.md) · [Decisions for review](#decisions-for-review)

**Reading guide.**
Start with the [duplicate that changes a logical axiom](evidence.md#one-duplicate-changes-a-logical-axiom) for the smallest reason to preserve encounter order.
The [dispatch schedule](#schedule) gives the proposed semantics.
The [migration table](#migration-by-responsibility) identifies which existing code to keep and which decisions move.

## What needs to change

The JavaScript reader at `04c74ee3` correctly loads the two original grouped inputs.
It returns five declarations and an annotation domain on q.
Only q's functional type remains unparsed.
It also passes the existing regression suite.
Yet adding an unrelated range on a previously declared class makes the same functional property a data property.
A later cardinality can bypass the caller's depth limit.
The group is a useful starting case and an insufficient stopping condition.

The defect is a mismatch of **when information becomes available**.
Several readers infer what a different reader probably knew.
They use final roles, graph iteration order, surviving subjects and the presence of a reifier as substitutes for events.
Those substitutes lose three different facts.

| Question                          | Information needed                                                   | Example                                                                                                        |
| --------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Did the handler see the fact yet? | Occurrence order, including repeated statements and import positions | A class known when a range arrives blocks an otherwise plausible datatype inference.                           |
| Is the statement still pending?   | The actual effect of the prior visit                                 | An unresolved reified functional type can be handled later. A resolved one cannot be retyped by a later chain. |
| What does this operation permit?  | Local expression and axiom rules, current evidence and caller limits | A data existential and an object minimum cardinality can both be correct uses of q.                            |

The [released consumer](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/TripleHandlers.java) makes these decisions as it visits statements.
The [RDF graph model](https://www.w3.org/TR/rdf11-concepts/#section-rdf-graph) supplies membership.
A graph alone cannot reconstruct the visits.
In a [controlled replay](evidence.md#one-duplicate-changes-a-logical-axiom), adding a duplicate left all graph members intact but changed the Java result from 12 to 13 axioms.

## Contract and scope

The reference is the released OWLAPI 5.5.1 distribution on the [selected Java surface](../../compatibility/java-api-surface.md), with the project's [behavior contracts](../../compatibility/behavior-profiles.md) and [decision ledger](../../compatibility/java-api-parity-decisions.json).
Keep applicable project decisions about recovery, structure, diagnostics, resource limits and manager ownership.
Treat new, stable differences from the released behavior as compatibility decisions.

[OWL 2 document conformance](https://www.w3.org/TR/owl2-conformance/#Document_Conformance), [mapping from RDF](https://www.w3.org/TR/owl2-mapping-to-rdf/#Mapping_from_RDF_Graphs_to_the_Structural_Specification) and [typing constraints](https://www.w3.org/TR/owl2-syntax/#Typing_Constraints) govern canonical OWL reconstruction.
They do not prescribe how a lax parser visits conflicting statements or how a Java hash table traverses its keys.
An accepted ontology can still violate OWL 2 DL.
A successful load with no reported leftovers does not establish losslessness.

| Route                                                                       | Selection and guarantee                                                                                                                                                                                                |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `java-owlapi-5.5.1`, default or explicit `compatible`, built-in RDF mapping | Use the new traversal for declaration and import discovery and for reconstruction, with independent mutable state for each. Decide eligibility once from the resolved configuration. No change to syntax detection.    |
| Java strict and preserve, all `normative-v1` modes                          | Use their existing paths. No additional event retention, traversal rules, role priorities or metadata policy. Keep the [preserve publication decisions](../../plans/2026-12-13-preserve-role-publication.md) separate. |
| Prepared and direct RDF translation                                         | Use the same reconstruction interface. A direct call can lack discovery, imported signatures or source history. Use the caller's available evidence only.                                                              |
| Public custom parsers and foreign factories                                 | Preserve current interfaces, identity, admission checks and transaction effects. A foreign dataset supplies its own iteration, with no promise to recover original syntax order or duplicates.                         |
| OWL/XML, Functional Syntax and other non-RDF readers                        | Unchanged. No Java traversal at the object-model or manager level.                                                                                                                                                     |

**Preserve the accepted scope.**
The Java slice starts after `d9de07e995d2baf95f66bfa52878f385d5366176`.
The current signed integration candidate is `04c74ee34fabc7aa26cd69a3724b57ecada40119`.
Keep the gains on `5e7f9e38`, `9337c988` and the current candidate as regression controls alongside earlier successes and failures.
The narrow alternative discarded too many of the later successes.
The preserve-mode stop remains independent.

## One private traversal module

```mermaid
flowchart TD
  A[Accepted RDF events] --> B[Distinct graph and occurrence cursor]
  B --> C[Discovery]
  C --> D[Manager resolves imports]
  D --> E[Fresh Java-compatible traversal]
  B --> E
  E --> F[Select next visit]
  F --> G[Apply observations and typed operations]
  G --> H[Update roles, pending entries and staged results]
  H -->|More work in this or a later phase| F
  H -->|Phases complete| I[Resolve annotations, residuals and identity]
  I --> J[Checked document publication]
  G -->|Error or abort| K[Discard the current attempt]
```

The return edge advances a finite cursor.
It never schedules a global pass merely because a role changed.

The seam belongs between [RDF document preparation](../../../internal/parsing/rdf/rdfDocumentPreparation.js) and typed construction in [the RDF translator](../../../internal/mapping/rdfToOwlTranslator.js).
The Java-compatible interpreter is a private sibling of the existing interpreter.
Its public-to-the-package interface is one operation on an immutable input and a single-use attempt.
Illustrative names below are proposed.

```js
await interpretJavaRdf({
  phase,                  // discover or reconstruct
  read,                   // selected graph, ordered occurrences and origins
  configuration,
  importedSignature,     // reconstruction only, or absent
  declarationEntities,
  execution,
  dataFactory,
  transaction,
  diagnostics,
});
```

Discovery supplies local declarations, authored imports, a provisional header and the identity-deferral decision.
It cannot consume the reconstruction input or publish a completed ontology.
Reconstruction uses the existing private transaction and supplies header candidates, metadata and diagnostics.
The caller never sorts handlers, injects a guessed role or retries a failed statement on its own.

The module owns the following internal responsibilities.
These are cohesive operations within a document.
They require no new public classes or plug-in registry.

| Responsibility | Owns                                                                                                       | Reuses                                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Input view     | Selection, source coordinates, private Java keys and occurrence iteration                                  | Compact term dictionary, selected graph and read view                                       |
| Dispatch       | Handler registration, streaming observations, pending-store actions, phase transitions and nested dispatch | Released behavior as a specification, development-only registry checks                      |
| Evidence       | Separate class, datatype, object, data, annotation and individual memberships, their origin and visibility | Existing declarations, manager signature reader, vocabulary and typed term checks           |
| Construction   | Typed expression matches, list reads, annotation payloads and provisional axiom effects                    | Current data factory, expression builders, validation, structural keys and execution checks |
| Completion     | Remaining RDF, header payloads, identity candidates and final admission                                    | Existing metadata objects, transaction, build buffer and manager publication                |

Keep ordinary typed operations shared.
Give shared operations explicit operands and a small read context.
Move dependencies on mutable interpreter state behind the seam.
Avoid a callback for each private method.
Java-specific matchers and destructive reads live with Java traversal.
Only unconditional construction and validation belong in shared code.

### A visit is the unit of progress

A handler can establish evidence and still decline streaming consumption.
A constructor can consume several source rows for one axiom.
An annotation can be consumed even if its owner yields no axiom.
Therefore a single `handled` flag is insufficient.

1. Select the current dispatch family and the statement or nested operand.
   Read current memberships and the occurrence's origin.
   Never precompute the results of future visits.
2. Apply any observations that the Java handler makes while testing eligibility.
   Preserve their order even when the test returns false.
   If invoked, run the existing typed operation immediately.
   A nested request observes preceding updates in the same visit.
3. Record changes to roles, slots, list cells, pending entries, annotation context and staged output.
   Distinguish an operation-local typed use from an enduring membership.
   A visit can emit zero, one or several axioms.
4. Continue only after these effects are visible.
   A normal decline leaves the appropriate residual or pending state.
   A syntax error, resource error or abort ends this attempt through the original error path.
   There is no catch-and-reinterpret step.

Use a bounded explicit stack for nested translations and reifier dispatch to avoid unbounded JavaScript recursion.
It carries the current depth, owner, phase, payload and resume point.
Preserve a local attempt across cooperative yields.
Do not copy the full evidence state on each visit.

## Keep graph identity and encounter history separate

### Capture once at graph admission

Use the existing profile gate in [`createParserGraph`](../../../internal/parsing/rdf/streamPrimitives.js) with a dedicated internal Java-compatible traversal policy.
Replace the accidental dependence on the literal-`rdf:type` option.
Capture exactly one event per accepted normalized emission at the common graph insertion point.
Include resource and literal statements, built-ins and immediate duplicates.
An event refers to a row ID.
It does not own another quad, source string or parser callback object.

- [Turtle-family adapter](../../../internal/parsing/rdf/n3SyntaxAdapter.js) and [RDF/XML adapter](../../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js) retain their current validation, counts, diagnostics and resource checks.
- [JSON-LD adapter](../../../internal/parsing/jsonld/jsonLdSyntaxAdapter.js) can reuse a mutable record.
  Store only admitted IDs.
  If expansion already deduplicated output, the earlier occurrences are unknowable here.
- The order is initially the order of statements emitted by each provider.
  Compare with the Java reader for lists, nested resources, base resolution, literals and generated nodes.
  If a necessary distinction is lost before insertion, preserve that specific signal at the adapter.
  Do not assume order of tokens, stream chunks and completed RDF statements coincides.

### Storage decision

Extend [`CompactRdfGraph`](../../../internal/rdfjs/compactRdfGraph.js).
The distinct graph and provider indexes remain authoritative for ordinary queries.
First occurrences at ingestion already use consecutive physical rows.
Keep this identity sequence implicit.
On the first repeat, start a chunked sequence of row IDs for that event and **every** subsequent event.
Save the implicit prefix length.
A cursor yields `0…prefix−1` followed by the stored suffix.
The insertion result already identifies the correct row on a hit or miss.

For `A B A A C`, the distinct rows are `A=0, B=1, C=2`.
The prefix is 2 and the suffix is `0 0 2`.
A row returning after a different occurrence does not move its first position.
Consecutive duplicates still execute two lookups.
Keep a checked occurrence counter separate from the packed row representation.
Reuse the graph's supported row ID width and guard conversions.
Chunk indexing must not wrap at a 32-bit occurrence count.
Preserve existing representation and resource failures.

This choice needs no sorting and no extra sequence for duplicate-free graphs.
With 32-bit row IDs the suffix payload is four bytes per stored event plus chunk allocation overhead.
An early duplicate followed by many unique rows is its worst overhead relative to sparse duplicate pairs.
Benchmark that case.
An alternative stores a pair of unique-row count and repeat row ID per repeat.
Prefer it only if measured memory savings warrant the extra encoding and the high-duplicate case remains bounded.
Never retain both encodings as permanent parallel histories.

### Project and release safely

[Graph policy](../../../internal/rdfjs/graphPolicy.js) continues to select or merge before interpretation.
Share sealed data on an identity projection.
For a real projection, build an input-row to selected-row mapping while projecting each distinct quad.
Reserve an explicit excluded marker, with checked encoding.
Replay the original occurrence sequence once through that mapping to build a view-owned cursor.
Two graphs may collapse to one selected triple but still contribute two events.
Excluded rows cannot produce handler evidence.
Preserve original coordinates for diagnostics separately from the dense selected event index.

Projection can assign row IDs in a different order.
Use the implicit prefix only while the selected sequence agrees with physical row IDs.
Otherwise materialize the suffix starting at the first discrepancy, even if the selected graph has no duplicate.
A selected view must survive release of the original owned dataset.
Release the temporary mapping immediately and the cursor when the preparation is relinquished.
Never release a foreign caller's dataset.

Expose an ordered cursor in [`rdfReadView.js`](../../../internal/mapping/rdfReadView.js) alongside existing indexed lookups.
Foreign DatasetCore iteration is the best available traversal for that supplied view.
The [RDF/JS contract](https://rdf.js.org/dataset-spec/) leaves its order unspecified.
Record which evidence was actually available in comparison results.
Never infer a repeat's position from a total count.

Keep three distinct quantities throughout the load.

| Quantity                           | Purpose                                                                                                                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Original provider occurrence count | Existing Java-profile metadata before graph projection and the existing parser event budget at its current enforcement point |
| Selected occurrence sequence       | Java handler calls, pending lookups and source order                                                                         |
| Selected distinct graph            | RDF membership, indexes and normative triple counts                                                                          |

The Java profile uses `PARSED_ONE_HEADER` and reports no guessed declarations, as specified by [the active profile](../../../internal/behavior/ontologyBehaviorContext.js).
The general [RDF metadata table](../../compatibility/rdf-parser-metadata.md) needs its Java exception made explicit when implementing.
Independently validate syntax-generated list markers.
A virtual dispatch event cannot change the public count or consume an additional unit of the caller's statement budget.

## Dispatch and consumption

Use a version-specific registry for built-in types, axiom types and predicates.
Keep ordered lists of general handlers and expression matchers.
Compare effective keys, overwrite behavior, guards and order against the release registrations during development.
Keep operations handwritten and testable.
A method named `canHandleStreaming` may mutate state.
A generated boolean table cannot represent those effects.

### Schedule

The schedule follows [`TripleHandlers`](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/TripleHandlers.java) and [`OWLRDFConsumer.endModel`](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/OWLRDFConsumer.java).
Phase order is fixed.
Membership within a phase changes as handlers run.

| Phase                 | Visit                                                                                            | Rule that affects a later answer                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Streaming          | Each selected event exactly once in provider emission order with proven route adaptations        | Apply observations, run any streaming action and insert only unconsumed events. Activate actual import contributions at their events.                                                   |
| 2. End of input       | Mark the stream complete and finish supported SWRL processing                                    | Preserve the Java profile's existing feature support and validation. No second syntax parse.                                                                                            |
| 3. Ranges             | Pending resources accepted by the range handler                                                  | Apply the actual classified result, including `rdf:type` and anonymous data ranges. Earlier streaming observations stay historical.                                                     |
| 4. General assertions | Eligible non-reserved resource statements, then eligible literals                                | The ordered object and annotation readers, and the data, first-literal and annotation readers, can consume rows or attach ontology payloads.                                            |
| 5. Annotated axioms   | One pending resource traversal for axiom-type handlers                                           | Interleave `owl:Axiom`, all-different, disjoint classes, disjoint properties and negative property assertions. A list can affect a later reifier or conversely. No global list prepass. |
| 6. Ordinary dispatch  | Remaining resources, then literals                                                               | Include pending functional types, domains, chains, subproperties and eligible fallbacks. An earlier unsuccessful redispatch can leave a direct statement to visit here.                 |
| 7. Inverses           | Remaining eligible inverse-property statements in axiom mode                                     | Preserve the documented late inverse behavior. Do not recover annotations from an already cleared frame.                                                                                |
| 8. Completion         | Residuals, annotation publication, structural removals, header selection and transaction handoff | Separate metadata for unconsumed statements from suppressed annotation output. Freeze results only after the actual decisions.                                                          |

Deferring an axiom-type handler does not turn its marker into a generic class assertion.
For a registered resource predicate, a streaming decline puts the occurrence into the appropriate store.
It does not try every general handler.
In ordinary or reified dispatch, a specific handler that cannot handle the triple can allow the general readers to try.
Keep the two entry rules explicit.
Do not iterate the entire graph until no role changes.

### Pending state

All keys are document-scoped.
Keep original term and source coordinates alongside the private consumer identity.
Apply Java's supported vocabulary aliases to the same positions and at the same time as the released reader.
Keep literal identity and resource identity distinct.
The Java IRI used for ordering must never become the public blank-node ID or escape to another document.

| Store                        | Keys and updates                                                                                                                              | Visibility                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single-valued resource slots | Predicate then subject for `onProperty`, `someValuesFrom`, `allValuesFrom`, `onClass` and `onDataRange`. Each new resource replaces the slot. | Operand lookup or consumption only. No ordinary root iteration or residual entry just because a value remains. No blanket deletion of literals with the same predicate. |
| Resource roots               | Subject map, predicate map, insertion-ordered set of resource objects                                                                         | Every pending insertion looks up both maps, even when the object already exists.                                                                                        |
| Literal roots                | Independent subject and predicate maps, insertion-ordered set of converted literal identities                                                 | Independent capacity and traversal. Keep original lexical evidence for public metadata.                                                                                 |
| List cells                   | First resource, first literal and rest, keyed by list node                                                                                    | A peek for classification differs from translation. Preserve shared heads, typed item effects and destructive reads.                                                    |
| Auxiliary state              | Role memberships, imports, reifier operands, active payload stack, SWRL, class and expression caches, candidate IDs and output                | Each has its own lifetime. Pending membership cannot be inferred from output or from the graph's consumed marks.                                                        |

Model the actual operations separately.
A read of a slot, first-object removal, exact-value consumption and a membership check have different effects.
For ordinary stores, remove the last object's predicate entry and, when its map becomes empty, the subject entry.
Re-insertion creates a fresh entry.
The five slots have their own removal semantics.
Keep the graph immutable for ordinary lookup and public diagnostics.

**Snapshot at each level, at the time Java does.**
For a resource pass, freeze the sequence of subject **entries** on entry.
On reaching a subject, freeze the predicate entries in the referenced child map then.
On reaching a predicate, copy the surviving ordered object IDs then.
Process that snapshot, including entries already copied if another callback subsequently removes them.
Do not refetch a replacement child by key.
The handler itself may check present membership.
A new child in a parent already snapshotted waits for an eligible later pass.
Apply the same rule to literals.
Release each temporary view when exhausted.
A single up-front array of triples gets later removals wrong, and a live JS iterator can introduce new visits.

## Java collection order

The [Java Map contract](https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/HashMap.html) leaves traversal unspecified.
Reproduce the observable order of the chosen release environment inside a private ordering module.
Keep RDF identity, JS collection semantics and compatibility order separate.
There is no global sort of IRIs or handler classes.

### Minimal representation

Use native maps for key-to-entry lookup and insertion-ordered sets for the leaf values.
Attach a compact traversal index only to a Java map whose iteration can affect observations.
Subject maps, each subject's predicate map and the separate literal maps have independent histories.
For each such map store size, allocation state, capacity, threshold, and the ordered entry IDs in each occupied bucket.
Each entry holds its full key, spread hash and child reference.
Support lookup, lookup-or-create, remove, snapshot and release.
A slot overwrite uses its own operation.
Do not treat every collection as a `computeIfAbsent` map.

1. For a named IRI reproduce the exact `IRI.create` overload's namespace and remainder split.
   Reuse [`ncNameSuffix`](../../../internal/parsing/xml/xmlNames.js) where differential tests establish equivalence to Java XMLUtils.
   Test no suffix, Unicode, leading digits, separators, explicit namespace construction and reserved vocabulary.
   Java String hashing uses UTF-16 code units and 32-bit overflow.
   Add the two Java string hashes modulo 2³².
   Spread by XOR with the unsigned 16-bit right shift.
   Compare complete keys on collision.
   Document-scoped term IDs alone are unsuitable as hashes.
2. For ordinary OpenJDK 25 `computeIfAbsent` maps, start unallocated.
   The first call allocates 16 buckets with threshold 12.
   Before each lookup, grow if the prior size exceeds the threshold, including a lookup of a present key.
   For capacity C use the low bits selected by C − 1.
   A new ordinary entry goes at the front of its bucket.
   An existing one keeps its position.
   A value-set duplicate leaves value order unchanged.
   Record the operation at both map levels.
3. On doubling, partition the old bucket by the old capacity bit, retaining relative order within each half.
   Removal unlinks entries without shrinking the table.
   On traversal visit buckets in ascending index and their current entry sequence.
   A pending map that had entries removed has history independent of its final size.
   A later pass must see the actual current map.
   J10 in the [worked example](evidence.md#one-duplicate-changes-a-logical-axiom) distinguishes these rules from all final-size estimates.
4. **Do not assume every bucket stays a list.**
   The pinned JDK can grow early below capacity 64 and convert a long bucket to a tree at larger capacities.
   Tree root movement, deletion and split can change the linked iteration order.
   Tree encounter order is not a sorted tree walk.
   Compare with real Java `HashMap<IRI,…>` operations.
   Test insertion, repeated keys, equal low bits, equal full hashes, split, removal and reinsertion.
   Exercise both levels.
   Derive and verify the corresponding ordering transitions independently before claiming that lane.
   Avoid a general-purpose Java collection port.
   A representation may omit tree state only where it proves and tests the same observable sequence and work bound.
5. Equal hashes can reach a JVM identity tie-break.
   Blank identities can also be generated by a parser or global counter.
   Treat identity-dependent outcomes through the [variability rule](#decisions-for-review).
   A missing or unverified ordering lane blocks promotion for the relevant scope.
   Do not substitute insertion order or a random winner.
   Do not mask the gap with a new public error or a lower resource limit.

A test oracle can use real JDK maps and OWLAPI IRIs directly.
Compare entry sequences after every relevant mutation and on each snapshot.
Record map identity and operation kind.
A leaf set has different rules from its parent map.
For maps that are never enumerated, use ordinary native membership and skip the ordering index.

### Private blank-node keys

Separate the key for matching statements from the key used to compute encounter order.
The first is the existing document-scoped term identity.
The second is a private rendering for the reference reader.
Use [the data model's blank-node origin](../../../internal/rdfjs/dataModel.js) before public scope decoration.
For explicit Turtle labels reproduce the released Turtle parser's NodeID conversion on the source label.
Do not hash the JavaScript document nonce or use a label from a different import.

For generated nodes use a document-local allocation sequence driven by the reference syntax events.
Allocate once at node creation, including intermediate collection cells, and reuse the key on subsequent references.
Compare this deterministic numbering to the explicit reader with controlled counter starts.
If the available origin cannot distinguish allocation from first use, retain the allocation event at the adapter.
Never derive it from a later subject sort.
Classify changes driven by a JVM-wide counter or a Rio-generated prefix as a variability question.
Do not reproduce process-global state in a JS singleton.

The ordering module must expose the same operations in tests for named and anonymous keys.
Verify that two documents can reuse `_:x` without sharing a semantic node.
Verify separately that changing x to y can change Java dispatch within a single document.

### Worked transition through two passes

Consider a data range on q, a reified domain on q and a reified chain containing q.
The names x and y identify the two reifiers in [E7](evidence.md#how-to-reproduce-the-variable-cases).
The table describes the alternative visits under a common initial range result.

| Visit                  | Domain reifier first                                                | Chain reifier first                                                  |
| ---------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Range pass             | q has a data role.                                                  | q has a data role.                                                   |
| First annotated owner  | Emit the annotated data domain and consume its base.                | Translate the list, establish object q and emit the annotated chain. |
| Second annotated owner | The chain now establishes object q. The earlier domain is complete. | The domain sees both roles and takes the object reading.             |
| Ordinary resources     | No pending domain remains to retype.                                | No pending domain remains to retype.                                 |
| Completion             | Data range, data domain and chain.                                  | Data range, object domain and chain.                                 |

Change the domain to an unresolved functional type and remove the range.
If its reifier visits first, there is no role to emit and the direct type remains pending.
An eligible intervening chain can establish object q before the ordinary visit.
That visit can now emit the functional axiom, with the old payload already cleared.
This is the distinction between E7 and the retry required by E6.

## One source of evidence for every reader

Represent roles as **memberships**, including simultaneous ones.
Record the fact kind, term, document, establishing visit and origin (explicit, imported or inferred).
Track class, datatype and restriction membership separately.
Preserve every supported object, data or annotation role of a property.
Do not reduce them to one winning category per IRI.
A read is a view at the current visit.
Returning an object property expression must not itself declare the predicate for every later use.

A small registry describes the released dispatch families.
The module updates facts in place at the visit that establishes them.
For optional diagnostics keep only the first establishing edge for each distinct membership and bounded counters.
Full event tracing belongs in test instrumentation.
The Java path has no preserve proof scores, grouped ballots or whole-document fixed point.

### Streaming and links

- Declarations, inverse links and object-only characteristics can establish object evidence despite an annotation role.
  Use the actual streaming handlers to decide which occurrences are consumed.
  Exclude already consumed class assertions, named subclass pairs, identities and characteristics from pending order.
- In the released `inferTypes(s,o)` sequence, try class of o, datatype of o, class of s, then datatype of s.
  Transfer the first applicable kind to the other endpoint.
  Apply this at each handler that invokes it, including range and equivalence, with the facts then present.
  Retain the inferred **filler** as well as later property evidence.
  Do not propagate a datatype through a class that was already known.
  A later final range decision cannot rewrite that earlier visit.
- `onDataRange` can establish its target as a datatype.
  A `someValuesFrom` event can establish a data role using the current `onProperty` slot and a datatype already visible.
  The same property use with a class filler does not symmetrically declare an object property.
  Keep `rdf:type`'s literal, resource and header handling distinct.
  Its logical roles remain visible to the ordinary domain and functional readers.
- Reproduce the [released subproperty handler](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/TripleHandlers.java) in two stages.
  At a link consider the superproperty's object, data and annotation evidence first.
  The released data-superproperty branch reaffirms the superproperty.
  Only without those earlier branches can evidence from the subject propagate to the superproperty.
  At final dispatch try shared object roles, then shared data roles.
  Next try the superproperty's logical role and finally annotation recovery.
  A newly known subject alone cannot type a previously unknown superproperty.
  Keep equivalent and disjoint handlers separate.

### Typed uses and limits

Run the [ordered expression matchers](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/Translators.java) at the point of use.
Reuse the typed constructors for restrictions, cardinalities, values, booleans, data ranges, lists and annotations.
The first compatible object matcher may win on a dual filler or mixed-role cardinality.
A data existential can coexist with an object minimum over a property with independent object evidence.
With only data support, sibling cardinalities and universal restrictions can use that data role.
A disjoint data axiom must not globally forbid an object list member.

Check depth before each child access, including named shortcuts, inverse expressions, cached values and reified paths.
A completed cache hit must prove the same remaining depth as replaying that use.
Retain the required relative depth or validate through the ordinary entry point.
Preserve the existing direct versus nested observation and error fields.
Validate explicit cardinality qualifiers and list arity.
A cache entry cannot license a new role.
Preserve intentional Java reuse of a shared translated node.
An eligibility cache must still reflect the current evidence.

### Reification, lists and retries

1. Use the visit of the actual axiom-type owner to process a reifier.
   Read source, predicate, target or literal and payload according to the handler.
   Redispatch the represented statement through ordinary dispatch at that instant.
   It may have a structurally equal but physically separate list head.
   Keep the repository's [detached target conditions](../../compatibility/behavior-profiles.md) for missing, ambiguous or nonmatching structures.
2. A matching reified `onClass` or `onDataRange` can fall through to a declared object assertion, even for an object/data pair.
   The other three resource slots have their own handlers.
   Keep the original slots out of the root sweep.
   Do not lose genuine assertion annotations by testing just the winning category.
3. Associate the pending payload with this invocation.
   Consume it according to the actual handler.
   Clear the frame on exit, including a decline.
   When an annotated result warrants suppression, identify its unannotated structural counterpart and stage removal.
   Do not suppress a base simply because a reifier exists.
   Preserve unrelated annotation groups on the same logical structure.
4. A functional type checks object and data membership independently in that order.
   Both can emit.
   The first eligible reading takes the current payload.
   If neither is eligible, leave a direct pending type available to ordinary dispatch.
   A later successful retry cannot inherit the earlier unused label.
   An unsuccessful invocation with no direct source does not invent a residual row.
5. Keep disjoint list owners and reifiers in the same annotated pass.
   Select the list translator using the first member visible **then**.
   Translating actual members establishes the corresponding roles at that point.
   A chain contributes at its own dispatch.
   This can happen early through reification or at the ordinary visit.
   No retroactive role publication.
6. Reuse list validation with an operation-specific cursor.
   Preserve first-resource versus first-literal lookup, rest consumption, `rdf:nil`, shared-head reuse and cycle detection.
   Never repeatedly walk a shared tail just to discover its category.
   Respect the existing orphan `hasSelf`, detached annotation and late inverse contracts.

### Header, metadata and publication

Use the same eligible header attachments for both ontology annotations and ID selection.
Preserve the distinction between ordinary annotation **axioms** and annotations **on the ontology**.
A streamed property can own a literal data assertion and a resource-valued annotation on the selected header.
Apply the released general-predicate and reserved-vocabulary tests first.
Collect the matching existing payload for that invocation.
Only if it is empty can the fallback resource annotation be added.
Do not convert a structural predicate such as `rdfs:subClassOf` into a header annotation.

Recognizing and consuming a statement, emitting an axiom and retaining an annotation payload are independent actions.
When annotation axioms are disabled, consume an eligible fallback annotation domain without publishing it.
Preserve payloads on retained logical axioms according to their handlers.
Keep unmatched triples in immutable loader metadata even when warnings are disabled.
Emit optional diagnostics once with the original selected term identities and positions.
Never substitute a count for comparing the actual residuals.

Resolve header candidates against the same final payload and import context.
Keep provisional identity, final ontology ID, document IRI and imported identity distinct.
Only the [manager](../../../model/owlOntologyManager.js) handles ID collisions, authorization, import lookup and registration.
Reuse [`publishRdfTranslation`](../../../internal/parsing/rdf/rdfDocumentPreparation.js) for established ordering, build transfer and deferred identity.
Never reopen external access from a handler.

## Lifetime, cost and migration

### Discovery and reconstruction

| Stage                 | Permitted work and ownership                                                                                                                                                                                                                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preparation (CP2)     | Select the graph, build immutable evidence, discover local declarations and authored imports, and decide whether identity must be deferred. Retain the current parser fallback and preparation error timing. Do not select logical winners here.                                                                           |
| Import gap            | Pause the existing reconstruction clock as today. The manager resolves authorized dependencies, preserves successful Java imports and handles cycles. No Java cursor, consumed set or speculative axiom is shared between attempts.                                                                                        |
| Reconstruction (CP3)  | Resume the same spent budget. Create fresh mutable stores. Instantiate the manager's `#javaImportSignature` reader once for the attempt. At each import event, incorporate the admitted signature of each reachable member once. The root is already visited. A later import cannot leak through a diamond or a back edge. |
| Completion or failure | Freeze the result once, or discard the current document's unfinished state. Keep already completed Java imports. Release prepared graphs, origin mappings, temporary keys, pending stores, stacks and derived caches on success, error or cancellation. No subsequent document inherits them.                              |

Separate complete declaration membership used by the existing manager from evidence available for streaming decisions.
Keep current treatment of previously managed imports and resolved signatures.
A lookup is not permission to load another document.
Reconstruction failure does not restart parser selection.
A direct translation uses the available declarations and the existing direct-call contract.
It does not simulate manager callbacks.

### Staging and budgets

Retain `OntologyTransaction`, [`OntologyBuildBuffer`](../../../internal/model/ontologyBuildBuffer.js) and structural equality.
They currently reject a new distinct axiom at the cap.
A provisional unannotated base followed by its annotated replacement must not consume two final slots.
Conversely, suppressing a real later axiom to stay under the cap would be a semantic failure.

- Admit irrevocable values through the normal checked path.
  For a structural family with a possible replacement, reserve one slot for the first qualifying output.
  Track surviving annotated variants by their exact keys, the unannotated key and any removal obligation.
  A replacement can use the reservation.
  A second distinct retained variant requires its own reservation.
  Deduplicate structural equals before charging.
  A payload-free or unsuccessful reifier cannot reserve output by itself.
- Keep unresolved candidates and header conversions local until the appropriate handler settles them.
  Track the lower bound on final distinct axioms.
  Reject when the contract requires and check exact final admission before transfer.
  Use the same quota for reservations and ordinary admissions.
  Reserve output order with a sequence number where the public contract observes order.
  Do not send speculative callbacks to custom factories or transactions twice.
- Validate the scheme against the actual admission order and error precedence on owned and foreign paths.
  A fully buffered second ontology or an unbounded queue of provisional variants is unacceptable.
  If the current buffer cannot hold a reservation, justify a private extension with measurements.
  Never increase `maxAxioms` internally or defer all limit checks until return.
- Preserve the units for `maxQuads`, input, literal, list, blank-node, expression, annotation and import limits.
  Preserve timeout and abort checks.
  Check both selection and construction.
  Cover hashing, growth, snapshots, lists, duplicate runs, projection and final removal, even when nothing is emitted.
  Use the existing execution controller and host-turn mechanism.
  Never multiply two sampling intervals.
  Propagate the caller's exact abort reason.

### Work model

Let E count accepted events and U distinct rows before selection.
Let P count peak live pending entries, including keys and values.
F counts live role and cache facts, and A counts retained structural output.
Report source bytes and term text separately.
Output and import closure work are not constant.

| Operation                   | Target and required observation                                                                                                                                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ingestion and projection    | One pass over incoming events. At most one extra occurrence remap for a non-identity projection, plus the existing graph indexes. Account for the temporary U-entry mapping and the peak overlap of input and output storage.                                                  |
| Streaming                   | One visit per selected event per necessary phase. Count attempted map lookups, new entries, role writes and typed actions separately. No global recomputation per link, property, duplicate or reader.                                                                         |
| Pending passes              | A fixed number of traversals. Charge scanned bucket capacity plus live entries and copied IDs, including partly emptied maps. Count growth and collision operations separately. Do not claim worst-case linear time for arbitrary hashes.                                      |
| Expressions and annotations | Charge actual nested visits, structural equality, list length, payload work and constructed output. Reuse shared translations only under the released sharing rules. Index detached targets once, with exact equality on a match. Avoid scanning every chain for each reifier. |
| Storage                     | Aim for the existing distinct graph plus the event suffix, O(P + F + A) working records, variable-size payloads, bucket capacity and live nested snapshots. Measure bytes and peak retention. Java has no finite default JS ceiling for several of these resources.            |

These are estimated costs.
Require operation counts at increasing widths and controlled comparisons on real loads.
A result with fewer axioms, missing pending statements or different imports is ineligible for a speed claim.

### Migration by responsibility

| Existing owner                                                                                                                                                                         | Keep and adapt                                                                                                                                                                        | Retire after parity                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Graph capture](../../../internal/parsing/rdf/streamPrimitives.js), [compact graph](../../../internal/rdfjs/compactRdfGraph.js), [read view](../../../internal/mapping/rdfReadView.js) | Typed rows, dictionary, indexes, graph selection, occurrence counter, source locations and single release                                                                             | Selective four-predicate repeat history and repeated sort of ad hoc evidence subsets once their last reader moves                                                                                        |
| [Java policy](../../../internal/behavior/ontologyBehaviorContext.js) and [translator](../../../internal/mapping/rdfToOwlTranslator.js)                                                 | Resolved policy, declaration/import discovery, typed operations and normal error paths                                                                                                | Independently authoritative `#resolveJavaRdfTypeRoles`, `#replayJavaTypeLinks`, `#replayJavaRangeEvidence` and inferred snapshots. Move needed observations into the same dispatch.                      |
| Property and annotation readers                                                                                                                                                        | Exact and detached reifier matching, typed operands, list validation, header resolution and structural equality                                                                       | `#trackJavaResource`, `#javaChainPrecedes`, retroactive list roles, blanket reifier exclusion and parallel property-role decisions. Replace them together when the new schedule owns all affected reads. |
| Manager and publication                                                                                                                                                                | Existing manager resolution, failure behavior, diagnostics and single-transfer buffer                                                                                                 | No extra public parser, flags, callbacks or second commit path                                                                                                                                           |
| [Java comparison harness](../../../util/owlapi-reference/RunRdfConsumerContract.java)                                                                                                  | Adapt the driver pattern in a new observation edition. Keep the [existing evidence verifier](../../../util/owlapi-reference/validate-released-oracle.mjs) and pinned receipts intact. | Test-only traces and temporary side-by-side execution in shipped paths. Retain public regressions.                                                                                                       |

Prove capture and the independent phase oracle first.
Next, run isolated attempts without publishing to the real manager or performing a second import.
Compare the first differing visit and the final public contract.
Switch the Java-compatible reader as one coherent unit only after all consuming paths use the same authority.
Do not ship a mixed mode, automatic retry with the old interpreter, or dual evaluation in production.
Keep rollback an explicitly authorized return to a signed edition with its known failures.

## Decisions for review

**Recommended policy for JVM variability.**
Compare complete outcomes for a fixed input, parser route, runtime and settings.
A stable released outcome requires exact parity.
For a variable automatic route, seek a deterministic result within its observed set.
Use the pinned explicit reader for that syntax as the proposed reference.
Keep each explicit reader's own stable observations as exact controls.
For E7 and E8 the explicit result was also observed under automatic selection.
Require that relationship for each exact input.
Do not choose an axiom-by-axiom union, majority vote, universal object preference or random imitation.
Do not generalize a finite sample into a blanket waiver.

The JS default and explicit-compatible modes should remain reproducible across source forms and machines.
Parser choice, explicit format and parsing mode are different dimensions.
No new caller option is proposed.
Escalate stable route disagreement or a missing stable reference to the compatibility owner.
Do the same if the explicit result lies outside the observed automatic set.
Record which observable, format, version and guarantee would change before making it normative.
Lack of evidence stays inconclusive.

| Decision                | Recommendation                                                                                                                                                           | Status                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Breadth                 | Retain the broader Java controls, ordinary valid inputs, historical matches and caller limits. No narrowing to named slots.                                              | Selected by owner                                            |
| Variable reader results | Use the deterministic representative rule above, only for characterized inputs. Maintain the full per-route evidence.                                                    | Proposed for compatibility review                            |
| Runtime edition         | Use the profile's pinned edition for qualification. Keep the measured later JDK separate until their relevant behavior is compared.                                      | Existing pin governs. Cross-edition proof open.              |
| Implementation reach    | Permit Java-only occurrence evidence and projection changes in the shared graph/read modules. Keep all other routes unchanged.                                           | Proposed expansion of the earlier translator-only repair     |
| Reuse and rights        | Independently implement the observed semantics over existing JS primitives. Use the JVM for development verification. No distribution of upstream implementation bodies. | Proposed. New source incorporation needs its own assessment. |

**Implementation planning** requires owner acceptance of scope and variability policy.
Each order-sensitive operation also needs a discriminating oracle.
**Integration** requires the [verification matrix](verification.md), signed reviews and resolution of material findings.
Separate project gates still apply.
This design does not confer either status.
