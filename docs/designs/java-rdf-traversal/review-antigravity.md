# Deep Review: Java-Compatible RDF Traversal (`design.md`)

**Subject:** [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md) (with companion specs [evidence.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/evidence.md) and [verification.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/verification.md))\
**Baseline inspected:** `94b642e0` / runtime checkpoint `04c74ee3`, cross-checked against the locked released OWLAPI `5.5.1` execution closure (`f760b3a4c107c6d5f90f856e5680c39b18af646f`) and Temurin `25.0.5.1+2-LTS`\
**Verdict:** **Architecture sound; revise specification before implementation planning.**

---

## Executive Assessment

The core architectural thesis of [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L5-L10) is **right**.
The post-hoc approximations in [rdfToOwlTranslator.js](file:///C:/Users/maksy/GitHub/owlapi/internal/mapping/rdfToOwlTranslator.js#L5707-L5774) and [rdfToOwlTranslator.js](file:///C:/Users/maksy/GitHub/owlapi/internal/mapping/rdfToOwlTranslator.js#L10351-L10416) (`#resolveJavaRdfTypeRoles`, `#replayJavaTypeLinks`, `#replayJavaRangeEvidence`, `#trackJavaResource`, `#javaChainPrecedes`) fail because OWLAPI 5.5.1's `OWLRDFConsumer` is an event-and-phase state machine whose output is path-dependent on:

1. **Full occurrence chronology**, including repeated triples that trigger `HashMap.computeIfAbsent` pre-lookup resizing (`J10`) and exact `owl:imports` arrival positions;
2. **Exact pending-store mutations across 8 fixed phases**, where declining `canHandleStreaming` / `canHandle` predicates still mutate role sets; and
3. **Simultaneous role memberships queried locally** at each visit rather than collapsed to one global winner per IRI.

Placing a dedicated private Java-compatible interpreter behind the internal preparation/translation seam—leaving `normative-v1`, Java `strict`, and `preserve` untouched, keeping [CompactRdfGraph](file:///C:/Users/maksy/GitHub/owlapi/internal/rdfjs/compactRdfGraph.js#L65) for indexed reads, using an explicit bounded stack instead of unbounded JS recursion, and keeping [owlOntologyManager.js](file:///C:/Users/maksy/GitHub/owlapi/model/owlOntologyManager.js#L1012-L1042) in charge of imports and publication—is clean, deep, and aligned with [.dependency-cruiser.json](file:///C:/Users/maksy/GitHub/owlapi/.dependency-cruiser.json) and [0013-bounded-private-read-models.md](file:///C:/Users/maksy/GitHub/owlapi/docs/adr/0013-bounded-private-read-models.md).

However, auditing every technical claim against the released OWLAPI 5.5.1 bytecode/sources, OpenJDK 25 `HashMap`, and the current JS adapters uncovered **3 blocking defects (P0)**, **6 high-severity semantic/architectural gaps (P1)**, and **3 medium-severity storage/collection/governance issues (P2)**.

| ID       | Severity | Area                              | Summary                                                                                                                                                                                                    |
| :------- | :------- | :-------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0-1** | Blocking | Oracle provenance & header ID     | `owlapi-parsers-5.5.1-sources.jar` (`6c57e6da…`) cited in `evidence.md` is a contaminated post-5.5.1 build (`b61ebe2da`) with `ontologySubImportIRIs`, breaking `E3` and Brick parity if followed.         |
| **P0-2** | Blocking | Variability & blank-node keys     | Explicit `TurtleDocumentFormat` and `RDFXMLDocumentFormat` also vary across loads (and after `owl:imports`) via JVM-static `NodeID.COUNTER`; RDF/XML and Rio blank-node key rules are omitted.             |
| **P0-3** | Blocking | Reification failure parity (`E6`) | Labeled `E6` without an earlier axiom throws `IllegalStateException` in released Java 5.5.1 (`lastAddedAxiom == null`), contradicting `design.md` and `verification.md`.                                   |
| **P1-1** | High     | Literal pending store             | `OWLRDFConsumer.getLiteralObject(..., true)` never removes empty subject maps from `litTriplesBySubject`, contradicting `design.md` L302–316 and altering `HashMap` resize timing.                         |
| **P1-2** | High     | Slot consumption & IRI split      | `isTriplePresent` on the 5 resource slots ignores object equality; reusing `ncNameSuffix` splits `"_:"` blank-node IRIs that Java `XMLUtils` explicitly leaves unsplit.                                    |
| **P1-3** | High     | Streaming & matcher quirks        | Omits `TPAllValuesFromHandler` Phase-1 `ce(s)` translation/caching, `TPAnnotated*` mid-stream declaration firing, `isObjectPropertyLax(mainNode)` bug, and dual-role `anns()` asymmetries.                 |
| **P1-4** | High     | CP2 discovery & cyclic imports    | Full 2× traversal in CP2 is wasteful; CP2 must widen `deferOntologyIdentity` or `E3` fails before CP3; cyclic imports `A → B → A` see an empty root snapshot during the import gap.                        |
| **P1-5** | High     | `maxAxioms` reservation math      | Current asymmetric "unannotated base then annotated replacement" model falsely rejects `J6` at exact `maxAxioms` when Phase 5 emits the annotated axiom before Phase 6 visits the base.                    |
| **P1-6** | High     | Syntax-adapter event order        | `turtleStreamParser.js` (`([…])`, `((…))`) and `rdfXmlParser.js` (`parseType="Collection"`, `rdf:List` emission) diverge from Java callback order *before* `CompactRdfGraph.add`.                          |
| **P2-1** | Medium   | Graph projection & suffix cost    | `CompactRdfGraph.project()` currently iterates `#orders[0]` (subject-sorted), forcing full $O(E)$ suffix materialization on duplicate-free named graphs; sparse repeat pairs avoid early-duplicate blowup. |
| **P2-2** | Medium   | `HashSet(0)` & list sharing       | `swrlRules` / `ontologyIRIs` use `new HashSet<>(0)` (initial capacity 1, tail-insertion, post-insert resize); `sharedAnonymousNodes` list reuse depends on `isAnonymousSharedNode`.                        |
| **P2-3** | Medium   | Residuals & repo governance       | Clarify synonym-normalized terms in `getUnparsedTriples()` vs original diagnostics, and add provenance/rights/import-map/governance updates to the migration table.                                        |

---

## P0 — Blocking Findings

### P0-1. The `owlapi-parsers-5.5.1-sources.jar` cited in `evidence.md` is a post-5.5.1 snapshot that contradicts released 5.5.1 on `E3` and Brick

> [!CAUTION]
> Following the local parser source JAR recorded in [evidence.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/evidence.md#L27) (`SHA-256: 6c57e6da5ccd0d0f1281a970af1f452562d12cc166fb89daeac419db80be1087`) will implement **post-5.5.1** `chooseAndSetOntologyIRI()` semantics and break both `E3` in [verification.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/verification.md#L125) and the Brick header-collision suite in [rdfConsumerCompatibility.test.js](file:///C:/Users/maksy/GitHub/owlapi/model/rdfConsumerCompatibility.test.js#L2501-L2609).

- **Evidence:**
  - [evidence.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/evidence.md#L27) records `owlapi-parsers-5.5.1-sources.jar` (`6c57e6da…`) as *"Local parser source JAR used to check handler methods"*, and [evidence.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/evidence.md#L215) notes *"The Maven source JAR and repository tag need not have identical line offsets."*
  - Hash inspection against [java-dependencies.lock.json](file:///C:/Users/maksy/GitHub/owlapi/docs/compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json) shows that the local Maven repository's `owlapi-parsers/5.5.1/` artifacts (`owlapi-parsers-5.5.1.jar` = `959af1ac…` vs locked Central `59dd6c8c…`, and `owlapi-parsers-5.5.1-sources.jar` = `6c57e6da…` with empty `_remote.repositories` origin) were overwritten by a local `mvn install` from historical research commit `b61ebe2da83daceebb3e7ba7afbd2582c9240c33` (`owlapi-parent-5.5.1-9-gb61ebe2da`; see [behavior-profiles.md](file:///C:/Users/maksy/GitHub/owlapi/docs/compatibility/behavior-profiles.md#L139-L140)).
  - Between `f760b3a4c1` (released `5.5.1`) and `b61ebe2da`, upstream commit `b1768cdf6` added `ontologySubImportIRIs` to `OWLRDFConsumer` and `TPImportsHandler`:
    - **Released `5.5.1` (`f760b3a4c1`):** `if (ontologyIRIs.contains(iri)) { candidateIRIs.remove(iri); }` — `:root` is removed by `:root :q :root`, leaving `:leaf` removed by `:root :q :leaf`, so `E3` loads as an **anonymous** ontology without colliding with pre-registered `:root` and `:leaf`.
    - **Cited source JAR (`6c57e6da…` / `b61ebe2da`):** `if (ontologyIRIs.contains(iri) && !ontologySubImportIRIs.contains(iri)) { candidateIRIs.remove(iri); }` — because `:root owl:imports :leaf` puts `:root` in `ontologySubImportIRIs`, `:root` is **not** removed, and `E3` throws `OWLOntologyAlreadyExistsException: Ontology already exists. OntologyID(OntologyIRI(<urn:roles:root>))`!
  - (The same `b61ebe2da` checkout also includes commit `4c92e010d`, changing `XSDVocabulary.G_MONTH_DAY` from released `"gMonthYear"` to `"gMonthDay"`, which would break [rdfConsumerCompatibility.test.js](file:///C:/Users/maksy/GitHub/owlapi/model/rdfConsumerCompatibility.test.js#L69).)
- **Required fix:** Purge/replace the contaminated `6c57e6da…` entry in [evidence.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/evidence.md#L27) with the genuine Maven Central `owlapi-parsers-5.5.1-sources.jar` (or exact `f760b3a4c107c6d5f90f856e5680c39b18af646f` tag blob digests), and explicitly state in [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L519-L535) that `chooseAndSetOntologyIRI` follows `f760b3a4c1` (no `ontologySubImportIRIs` exemption).

---

### P0-2. Explicit-reader variability policy fails on generated blank nodes (`NodeID.COUNTER`) and omits RDF/XML & Rio private-key encodings

[design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L631-L636) proposes:

> *"A stable released outcome requires exact parity. For a variable automatic route, seek a deterministic result within its observed set. Use the pinned explicit reader for that syntax as the proposed reference. Keep each explicit reader's own stable observations as exact controls."*

And [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L389-L398) proposes reproducing `TurtleParser`'s `NodeID` conversion for explicit labels and a document-local allocation sequence for generated nodes.

Three concrete facts in released OWLAPI 5.5.1 break this policy as currently formulated:

1. **Explicit `TurtleDocumentFormat` and `RDFXMLDocumentFormat` are themselves variable across loads on unlabelled blank nodes (`[...]`, `[]`, anonymous XML elements):**
   - `E7` and `E8` in [evidence.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/evidence.md#L51-L55) appeared 24/24 deterministic on explicit Turtle **only** because their reifier/disjoint-list subjects used authored labels `_:x` and `_:y`.
   - Standard OWL 2 RDF serializations (including OWLAPI's own Turtle and RDF/XML renderers) serialize `owl:Axiom` and `owl:AllDisjointProperties` as **unlabelled** blank nodes (`[ a owl:AllDisjointProperties; … ]` or `<owl:Axiom>`).
   - For every unlabelled blank node, both explicit `TurtleParser.getNextBlankNode(null)` and explicit `RDFParser`/`StartRDF` call `NodeID.nextAnonymousIRI()`, which increments a **JVM-wide `private static final AtomicLong COUNTER = new AtomicLong(Integer.MAX_VALUE)`** (`" _:genid2147483648"`, `"_:genid2147483649"`, …).
   - Live verification on Temurin `25.0.5` with explicit `new TurtleDocumentFormat()` on bracketed `E8` (`[ a owl:AllDisjointProperties; owl:members (:r :q) ] . [ a owl:AllDisjointProperties; owl:members (:q :p) ] .`) alternates within one JVM process:
     - **Run 0 (fresh JVM start, `COUNTER = 2147483647`):** `[Declaration(ObjectProperty(:r)), DisjointObjectProperties(:p :q), DisjointObjectProperties(:q :r)]`
     - **Run 1 (second load in same JVM, fresh `OWLOntologyManager`):** `[Declaration(ObjectProperty(:r)), DisjointDataProperties(:p :q), DisjointObjectProperties(:q :r)]`
   - Consequently, [verification.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/verification.md#L19)'s protocol (*"Repeat order-sensitive inputs in fresh JVMs and with fresh managers in one JVM"*) will observe variability **on the explicit reader itself**.
2. **Even in a fresh single-load JVM, `owl:imports` shifts `NodeID.COUNTER` mid-stream in Java but not in JS CP2:**
   - In Java, `TPImportsHandler` loads an imported ontology **synchronously mid-stream**, advancing `NodeID.COUNTER` by however many generated blank nodes the imported closure allocates before numbering the root document's post-import blank nodes.
   - In JS ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L392), [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L546-L548)), CP2 parses the entire root document and numbers its generated blank nodes document-locally *before* resolving imports.
     Thus even a fresh single-load JVM can disagree deterministically with a document-local `2147483648 + k` sequence after an `owl:imports` statement.
3. **Blank-node private keys differ across explicit syntaxes (not just Turtle):**
   - **Explicit Turtle (`TurtleParser`):** `NODEID` token `t.image` retains `"_:"` (e.g. `"_:x"`), so `NodeID.getIRIFromNodeID("_:x")` yields **`"_:genid-nodeid-_:x"`** (with a second `"_:"` AND `.replace("genid", "")` stripping every `"genid"` substring from the label; note also `getIRIFromQName` has a legacy `"_:"` branch producing `getIRI("genid" + local)`).
     Generated nodes get `"_:genid" + counter`.
   - **Explicit RDF/XML (`StartRDF`):** `rdf:nodeID="x"` passes `"x"` without `"_:"`, yielding **`"_:genid-nodeid-x"`** (no inner `"_:"`, `"genid"` stripped).
     Generated nodes get `"_:genid" + counter`.
   - **Explicit N-Triples, N-Quads, TriG, JSON-LD (`RioParserImpl` + `RioOWLRDFConsumerAdapter`):** OWLAPI 5.5.1 has **no** non-Rio explicit reader for these four formats; even explicit format selection runs RDF4J Rio, which prefixes `"_:genid-nodeid-" + bnode.getID()` without stripping `"genid"`, randomizes/rotates blank-node prefixes per parse unless `PRESERVE_BNODE_IDS` is set, and marks **all** blank nodes as `isAnonymousSharedNode == true`.

- **Required fix:**
  1. Revise the variability rule ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L629-L652)) to cover **both** Rio blank-node prefix variability **and** `NodeID.COUNTER` variability (within-JVM multi-load and mid-stream `owl:imports` counter shifts on explicit readers): anchor JS deterministic numbering to a fresh-JVM document-local counter starting at `Integer.MAX_VALUE + 1` (`2147483648`), and require the JS outcome on counter-sensitive inputs to lie within the explicit reader's observed fresh-JVM / varied-counter set (specifically matching fresh-JVM single-document Run 0 when no import precedes the blank nodes).
  2. Specify the exact per-format private blank-node key formulas for Turtle, RDF/XML, and Rio-backed formats in [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L383-L403).

---

### P0-3. Labeled `E6` throws `IllegalStateException` in released Java 5.5.1 when no earlier axiom exists (`lastAddedAxiom == null`)

- **Where:** [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L158-L160), [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L418-L422), [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L494-L505), and [verification.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/verification.md#L128) (`E6, J7, R6, C9`).

- **What actually happens in OWLAPI 5.5.1:**
  In `TripleHandlers.TypeAxiomHandler.handleTriple(s, p, o)`:

  ```java
  if (!annotations.isEmpty()) {
      OWLAxiom ax = consumer.getLastAddedAxiom();
      if (!verifyNotNull(ax, "no axiom added yet by the consumer").getAnnotations().isEmpty()) {
          consumer.removeAxiom(ax.getAxiomWithoutAnnotations());
      }
  }
  ```

  [verification.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/verification.md#L128) instructs:

  > *"Functional q and Chain(h,q,p) with a reifier of the type and no payload. Run both orders of chain and type, **with and without an extra class declaration. Add a label on the reifier as a separate case.**"*

  Live execution on released OWLAPI 5.5.1 confirms:
  - **With `:C a owl:Class .` + `rdfs:label "hi"` on the reifier:** `lastAddedAxiom` is `Declaration(Class(:C))` (unannotated), so `verifyNotNull` passes, the label is cleared by `handlerAccessor.handle`, and Phase 6 emits `[Declaration(Class(:C)), FunctionalObjectProperty(:q), SubObjectPropertyOf(ObjectPropertyChain(:q :p) :h)]`.
  - **Without `:C a owl:Class .` + `rdfs:label "hi"` on the reifier:** Zero axioms have been emitted prior to Phase 5 (`lastAddedAxiom == null`), `TypeFunctionalPropertyHandler` emits nothing, and `verifyNotNull(ax, …)` **throws `java.lang.IllegalStateException: no axiom added yet by the consumer`**!
  - Furthermore, if an **unrelated annotated axiom** `Ax0` *was* emitted earlier (`lastAddedAxiom == Ax0` with non-empty annotations), a declining labeled reifier in Phase 5 schedules `Ax0.getAxiomWithoutAnnotations()` for removal!

- **Required fix:** Explicitly specify `lastAddedAxiom` tracking in [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L494-L505) (either reproducing the `lastAddedAxiom == null` failure and prior-axiom removal side effect under `java-owlapi-5.5.1`, or recording an explicit parity decision in [java-api-parity-decisions.json](file:///C:/Users/maksy/GitHub/owlapi/docs/compatibility/java-api-parity-decisions.json)) and update [verification.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/verification.md#L128) accordingly.

---

## P1 — High-Severity Specification & Architectural Gaps

### P1-1. Literal pending-store removal rule contradicts `OWLRDFConsumer.getLiteralObject`

[design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L302-L304) and [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L316) state:

> *"For ordinary stores, remove the last object's predicate entry and, when its map becomes empty, the subject entry. Re-insertion creates a fresh entry. … Apply the same rule to literals."*

In released `OWLRDFConsumer.java`:

- `getResourceObject(s, p, true)` (`L1929–1934`) and `isTriplePresent(s, p, o, true)` (`L2066–2071`, `L2105–2109`) remove empty `predObjMap`s **and** remove `s` from the outer subject map.
- **`getLiteralObject(s, p, true)` (`L2007–2009`) removes `p` from `predObjMap` when `objects.isEmpty()`, but NEVER calls `litTriplesBySubject.remove(subject)` when `predObjMap.isEmpty()`!**
- Even in `mapAnnotation` (`L1775–1783`), `OWLRDFConsumer` calls `getLiteralObject(n, p, true)` *first* (emptying `predObjMap` and removing `p`), so the subsequent `consumeTriple(n, p, litVal)` (`isTriplePresent`) sees `objects == null` and returns `false` without removing `n` from `litTriplesBySubject`.

**Impact:** Every subject whose literals are consumed via `getLiteralObject(..., true)` (cardinalities, `hasValue` literals, `hasSelf`, `translateAnnotations`, `TypeAxiomHandler.getTargetLiteral`, SWRL literal arguments/annotations) **remains as a key in `litTriplesBySubject` mapped to an empty `HashMap`**.
That keeps `litTriplesBySubject.size()` higher—triggering earlier `HashMap` doubling on subsequent `addTriple(s, p, lit)` calls (e.g., `TypeSelfRestrictionHandler` patching `owl:hasSelf "true"^^xsd:boolean` during streaming) and retaining the subject's original bucket slot on re-insertion.
Model `getLiteralObject(..., true)` vs `isTriplePresent(..., OWLLiteral, true)` asymmetrically as Java does.

---

### P1-2. Single-valued resource slot consumption ignores object identity, and `ncNameSuffix` mis-splits `"_:"` blank-node keys

1. **Five single-valued resource slots (`onProperty`, `someValuesFrom`, `allValuesFrom`, `onClass`, `onDataRange`):**
   [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L301-L305) distinguishes *"a read of a slot, first-object removal, exact-value consumption and a membership check"* and notes *"The five slots have their own removal semantics"* without specifying them.
   In `OWLRDFConsumer.isTriplePresent(IRI subject, IRI predicate, IRI object, boolean consume)` (`L2051–2059`), when `predicate` is in `singleValuedResTriplesByPredicate`:
   - Java **never compares `object` against `subjPredMap.get(subject)`**;
   - It returns `obj != null` and, if `consume == true`, unconditionally calls `subjPredMap.remove(subject)` (deleting an overwritten slot value even when `object` was an earlier/different IRI!).
2. **`IRI.create` namespace/remainder split vs [xmlNames.js](file:///C:/Users/maksy/GitHub/owlapi/internal/parsing/xml/xmlNames.js#L82-L118) `ncNameSuffix`:**
   [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L338-L345) proposes reusing `ncNameSuffix` where differential tests match `XMLUtils`.
   Two differences exist right now:
   - `XMLUtils.getNCNameSuffixIndex` (`L221`) has an explicit guard `if (s.length() > 1 && s.charAt(0) == '_' && s.charAt(1) == ':') return -1;` so every blank-node `IRI` (`"_:genid2147483648"`, `"_:genid-nodeid-_:x"`, `"_:genid-nodeid-x"`) has `namespace = fullString` and `remainder = ""`.
     By contrast, `ncNameSuffix("_:genid-nodeid-x")` returns `"x"`, splitting the string and computing the **wrong 32-bit `IRI.hashCode()`** (`namespace.hashCode() + remainder.hashCode()`).
   - `XMLUtils.getNCNamePrefix` (`L288–290`) strips leading `Character.isWhitespace` characters when constructing `namespace`, and `IRI.create(prefix, suffix)` (`L114–129`) has a two-argument fast path where `prefix = "_:foo", suffix = "bar"` produces `("_:foo", "bar")` because `getNCNameSuffixIndex("_:foo") == -1`!

---

### P1-3. Omitted Phase-1 streaming side effects and counter-intuitive Java matcher quirks

[design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L440-L482) omits four specific `TripleHandlers` / `Translators` behaviors that materially alter role memberships, slot consumption, and annotation payloads:

1. **`TPAllValuesFromHandler.canHandleStreaming` eager Phase-1 translation and class typing (`TripleHandlers.java:1149–1163`):**
   During Phase 1 Streaming, when `(s, owl:allValuesFrom, o)` arrives and `prop = getResourceObject(s, owl:onProperty, false)` is non-null with `isObjectPropertyStrict(prop)` and `(!isAnon(o) || getClassExpressionIfTranslated(o) != null)`, Java:
   - Calls `addCe(o, false)` (marking `o` as a class expression **even if `o` is `xsd:string`**!);
   - Calls `addTriple(s, owl:allValuesFrom, o)` into the slot;
   - **Immediately translates and caches `ce(s)` in `translatedClassExpression` during Phase 1 Streaming** (consuming both `onProperty` and `allValuesFrom` slots and any `s a owl:Restriction` triple mid-stream!); and
   - Returns `true` (`consumed = true`).

2. **`TPAnnotatedSource/Property/TargetHandler` mid-stream `checkForAndProcessAnnotatedDeclaration` (`TripleHandlers.java:1181, 1200, 1219`, `OWLRDFConsumer.java:759–781`):**
   During Phase 1 Streaming, as soon as any node `s` has `owl:annotatedSource`, `owl:annotatedProperty = rdf:type`, and `owl:annotatedTarget` in `{owl:Class, owl:ObjectProperty, owl:DatatypeProperty, owl:AnnotationProperty, rdfs:Datatype, owl:NamedIndividual}` (even before `s a owl:Axiom` arrives, and without consuming the reification triples), Java immediately runs `handlerAccessor.handle(subject, rdf:type, target)` **mid-stream**, establishing the explicit entity role for all subsequent streaming triples and adding an unannotated declaration axiom (later removed in Phase 8 if `TypeAxiomHandler` attaches annotations).

3. **`ObjectSomeValuesFromTranslator` and `ObjectAllValuesFromTranslator` check `isObjectPropertyLax(mainNode)` on the restriction node, NOT on `owl:onProperty` (`Translators.java:1131, 1591`):**
   [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L469-L472) summarizes expression precedence qualitatively.
   In Java `Translators.java`, `ObjectSomeValuesFromTranslator.matchesLax(mainNode)` is:

   ```java
   isClassExpressionLax(mainNode, OWL_SOME_VALUES_FROM) && isResourcePresent(mainNode, OWL_ON_PROPERTY)
       || isObjectPropertyLax(mainNode) && isResourcePresent(mainNode, OWL_SOME_VALUES_FROM)
   ```

   Passing `mainNode` instead of `(mainNode, OWL_ON_PROPERTY)` is an upstream bug in OWLAPI 5.5.1—and it is the **exact mechanism** behind acceptance case `E2` ([verification.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/verification.md#L124)), allowing `[ owl:onProperty :q; owl:someValuesFrom xsd:string ]` to fall past `ObjectSomeValuesFromTranslator` into `DataSomeValuesFromTranslator` even when `:q` is declared `owl:ObjectProperty`!
   Likewise, `Translators.isDataRangeLax(node)` (`L476`) requires `consumer.isParsedAllTriples() && consumer.isDataRange(node)` (whereas `TripleHandlers.isDrLax(node)` at `L853` does not check `isParsedAllTriples()`).
   Document these exact predicates explicitly so an implementer does not "fix" them into symmetry.

4. **Three different dual-role annotation-draining rules (`TripleHandlers.java:1436, 1770, 2576`):**
   - `TPEquivalentPropertyHandler`: captures `Set<OWLAnnotation> anns = anns();` once and attaches `anns` to **both** `EquivalentObjectProperties` and `EquivalentDataProperties` (checking object then data).
   - `TPPropertyDisjointWithHandler`: checks **data before object** (`isDPLax` then `isOpLax`) and calls `anns()` inline each time, so only `DisjointDataProperties` receives the annotations when dual-typed.
   - `TypeFunctionalPropertyHandler`: checks **object before data** (`isOpLax` then `isDPLax`) and calls `anns()` inline each time, so only `FunctionalObjectProperty` receives the annotations when dual-typed (and the second unannotated `FunctionalDataProperty` overwrites `lastAddedAxiom`!).

---

### P1-4. CP2 Discovery cost, `E3` premature identity failure, and cyclic-import back-edge visibility

1. **Avoid running the full 8-phase Java traversal twice per document ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L63), [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L103-L118)):**
   `design.md` L63 states *"Use the new traversal for declaration and import discovery and for reconstruction, with independent mutable state for each"*, without bounding which phases `phase: "discover"` executes.
   Running Phases 1–8 in CP2 when CP2 discards all logical axioms ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L117)) doubles map-hashing and traversal cost on every load.
   CP2 only needs Phase-1 streaming discovery of authored `owl:imports` (including DAML/OWL11/OWL2 synonyms), explicit entity declarations (including streaming `checkForAndProcessAnnotatedDeclaration`), provisional ontology header IRIs, and the `deferOntologyIdentity` flag.
2. **CP2 `deferOntologyIdentity` precondition fails on `E3` unless widened ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L116), [rdfToOwlTranslator.js](file:///C:/Users/maksy/GitHub/owlapi/internal/mapping/rdfToOwlTranslator.js#L5547-L5561)):**
   Currently, [rdfToOwlTranslator.js](file:///C:/Users/maksy/GitHub/owlapi/internal/mapping/rdfToOwlTranslator.js#L5554-L5558) defers Java ontology ID publication in CP2 only if the header has an outgoing resource triple whose predicate is *already* in `#annotationPropertyIris`.
   In `E3` ([verification.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/verification.md#L125)), `:q` is typed as a `DatatypeProperty` via `:s owl:onProperty :q; owl:someValuesFrom :D` (`:D owl:equivalentClass xsd:string`), so `:q` is **not** in `#annotationPropertyIris` during CP2; yet in Phase 4 `GTPAnnotationResourceTripleHandler` converts `:root :q :root, :leaf` into ontology annotations and filters out `:root` and `:leaf`!
   If CP2 does not defer identity whenever `ontologyIRIs.size > 1` (which holds whenever any `owl:imports` triple exists, since `TPImportsHandler` adds both `s` and `o` to `ontologyIRIs`) and any ontology candidate has an unconsumed non-reserved resource triple (or collides with an already-registered ontology), CP2 will call `transaction.setOntologyID(:root)` in [rdfSyntaxParser.js](file:///C:/Users/maksy/GitHub/owlapi/internal/parsing/rdf/rdfSyntaxParser.js#L78-L79) and throw `ONTOLOGY_ALREADY_EXISTS` before CP3 ever runs.
3. **Cyclic imports (`A → B → A`) during the import gap ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L547-L548), [owlOntologyManager.js](file:///C:/Users/maksy/GitHub/owlapi/model/owlOntologyManager.js#L1012-L1042)):**
   In Java, `A` loads `B` synchronously mid-stream at `A owl:imports B`; if `B` imports `A` back, `B`'s `importsClosureChanged()` reads whatever declarations/axioms `A` already added to `A` *prior to* `A owl:imports B` (and none after).
   In JS, during the import gap between `A`'s CP2 and `A`'s CP3, [rdfSyntaxParser.js](file:///C:/Users/maksy/GitHub/owlapi/internal/parsing/rdf/rdfSyntaxParser.js#L78-L83) has committed **zero** axioms/declarations to `A`, so `B`'s `#javaImportSignature` sees an empty signature for `A`.
   [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L547-L548) and [verification.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/verification.md#L148) require cyclic-import parity without addressing how `B`'s CP3 observes `A`'s pre-import signature during the import gap.
4. **Direct `translate()` vs manager `reconstruct()` seeding of `declarationEntities` ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L65), [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L107-L108), [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L555)):**
   Specify explicitly that `declarationEntities` seeds initial memberships before Phase 1 visit 0 **only** on direct `translate()` calls (where no manager import-closure reader governs import timing).
   Note that `#javaImportSignature(root)` in [owlOntologyManager.js](file:///C:/Users/maksy/GitHub/owlapi/model/owlOntologyManager.js#L1014) currently returns `undefined` when `direct.length === 0`; use an explicit boolean or sentinel to distinguish a 0-import manager CP3 call from a direct `translator.translate()` call.

---

### P1-5. `maxAxioms` reservation model fails when a detached annotated axiom precedes its unannotated base (`J6`)

[design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L562-L571) frames staging around *"A provisional unannotated base followed by its annotated replacement must not consume two final slots."*

In **detached** reification cases such as `J6` ([verification.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/verification.md#L133): `:z owl:propertyChainAxiom (:q :p)` on list head `_:L1`, and `_:ax a owl:Axiom; … owl:annotatedTarget (:q :p); rdfs:label "hi"` on separate list head `_:L2`), the emission order is **reversed**:

1. **Phase 5 (`consumeAnnotatedAxioms`):** `_:ax` translates `_:L2`, emits the **annotated** chain axiom (`slots = 1`), and stages removal of the unannotated structural chain axiom.
   `(:z, owl:propertyChainAxiom, _:L1)` remains unconsumed in `resTriplesBySubject` because `_:L1 !== _:L2`.
2. **Phase 6 (`iterateResources`):** `(:z, owl:propertyChainAxiom, _:L1)` translates `_:L1` and emits the **unannotated** chain axiom.
3. **Phase 8 (`removeAxiomsScheduledForRemoval`):** Java removes the unannotated chain axiom emitted in Phase 6, leaving 1 chain axiom (+ `FunctionalObjectProperty(:q)` = 2 total axioms).

If `maxAxioms` is set to the exact final axiom count (`2` on `J6`), charging a new slot in Phase 6 when the unannotated base arrives after Phase 5 will falsely throw `ResourceLimitError("maxAxioms")`.

- **Recommended fix:** Replace the directional prose in [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L565-L575) with the exact order-independent per-structural-key quota formula.
  For each unannotated structural key $K$, track `annotatedVariants(K)` (set of distinct non-empty annotation-set keys), `hasUnannotated(K) ∈ {0, 1}`, and `removeUnannotated(K) ∈ {0, 1}`.
  The live quota charge of family $K$ is:
  $$\text{charge}(K) = |\text{annotatedVariants}(K)| + \bigl(\text{hasUnannotated}(K) \land \neg\text{removeUnannotated}(K)\bigr)$$
  Check $\sum_K \text{charge}(K) \le \text{maxAxioms}$ on every admission/staging transition.
  This handles base-then-annotated, annotated-then-base (`J6`), multiple distinct annotation groups on $K$, and duplicate emissions in $O(1)$ per event without buffering a second ontology.

---

### P1-6. Syntax-adapter emission-order and `rdf:List` inconsistencies occur *before* `CompactRdfGraph` admission

[design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L173-L186) captures occurrences at `CompactRdfGraph` insertion and notes *"Compare with the Java reader for lists, nested resources, base resolution, literals and generated nodes. If a necessary distinction is lost before insertion, preserve that specific signal at the adapter."* Three concrete adapter divergences already exist in the codebase and need explicit design decisions:

1. **Turtle collections containing blank-node property lists or nested collections (`([ :p :o ])`, `(( :a ))`):**
   - [turtleStreamParser.js](file:///C:/Users/maksy/GitHub/owlapi/internal/parsing/rdf/turtleStreamParser.js#L935-L948) allocates the outer list cell, allocates the `[ … ]` blank node, and **emits `(cell, rdf:first, blank)` before parsing/emitting the triples inside `[ … ]`** (and for `(( :a ))`, emits `(innerCell, rdf:first, :a)` and `(outerCell, rdf:first, innerCell)` before `(innerTail, rdf:rest, rdf:nil)`).
   - Java `TurtleParser.parseItemList` / `parseObject` (`L521–530`, `L459–467`) allocates `cell`, emits `(cell, rdf:type, rdf:List)`, recursively parses the inner `[ … ]` or `( … )` (**emitting all inner statements first**), and **only afterwards emits `(cell, rdf:first, resObject)`**.
2. **RDF/XML `rdf:parseType="Collection"` link vs `rdf:first` order:**
   - [rdfXmlParser.js](file:///C:/Users/maksy/GitHub/owlapi/internal/parsing/rdfxml/rdfXmlParser.js#L781-L787) emits `(parent.subject, parent.predicate, link)` **before** `(link, rdf:first, subject)`.
   - Java `StartRDF.ParseTypeCollectionElement` (`L473–489`) emits `(listCellIRI, rdf:first, valueIRI)` and `(listCellIRI, rdf:type, rdf:List)` **before** `(nodeElement.subjectIRI(), propertyIRI(), newListCellIRI)` (so `rdf:first` is already in `listFirstResourceTripleMap` when the parent triple streams!).
3. **Inconsistent synthetic `(cell, rdf:type, rdf:List)` emission between JS RDF/XML and JS Turtle:**
   - [rdfXmlParser.js](file:///C:/Users/maksy/GitHub/owlapi/internal/parsing/rdfxml/rdfXmlParser.js#L785-L786) **already emits** `(link, rdf:type, rdf:List)` when `#usesJavaBehavior` is active (counting toward `maxQuads` and `getTripleCount()`), whereas [turtleStreamParser.js](file:///C:/Users/maksy/GitHub/owlapi/internal/parsing/rdf/turtleStreamParser.js#L965-L970) does **not**, producing the 2-triple count gap documented in [evidence.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/evidence.md#L153-L157).
     Meanwhile, [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L249-L250) mentions *"virtual dispatch event"* for syntax-generated list markers, even though `TypeListHandler` in Java is a pure streaming no-op `consume` (unless `rdf:type` / `rdf:List` was never overridden, because `builtInTypes.get(rdf:List)` always wins in `handleStreaming`).
     Clarify why RDF/XML emits real `rdf:List` triples while Turtle does not, and drop dead virtual-event machinery if `TypeListHandler` has zero state side effects beyond `tripleLogger.count()`.

---

## P2 — Medium-Severity Storage, Collection, & Governance Issues

### P2-1. Multi-graph `CompactRdfGraph.project()` scrambles physical row order, and sparse repeat encoding avoids early-duplicate suffix blowup

1. **Physical-row iteration during projection ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L218-L229), [compactRdfGraph.js](file:///C:/Users/maksy/GitHub/owlapi/internal/rdfjs/compactRdfGraph.js#L500-L529)):**
   When `#graphBlocks` is present (TriG, N-Quads, JSON-LD named graphs), `CompactRdfGraph.prototype.project(selectedGraph)` currently iterates `this.#orders[0]` (sorted by `[graphRank, subjectRank, predicateRank, objectRank]`).
   That assigns physical row IDs in `result` in **subject-sorted order** rather than first-occurrence order, causing a discrepancy with the occurrence sequence at index `0` and forcing [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L227-L228) to materialize a full $4 \times E_{\text{selected}}$-byte suffix array **even when the selected graph has zero duplicates**.
   - *Fix:* In `project(selectedGraph)`, iterate physical input rows `0 … this.#rowCount - 1` (filtering `this.#term(row, 3) === targetGraphId` when selecting one graph).
     Then every duplicate-free single-graph projection retains monotonic physical row IDs `0 … U_sel - 1` with `prefix == U_sel` and **zero** suffix allocation.
2. **Early-duplicate worst case ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L193-L213)):**
   Under `java-owlapi-5.5.1` (`maxQuads = Infinity`), a single duplicate header triple at event #2 followed by $5 \times 10^6$ unique triples forces `prefix = 1` and allocates ~20 MiB of suffix chunks storing `0, 2, 3, 4, …, 5000000`.
   Storing sparse `(nextUniqueEnd, repeatRowId)` `Uint32` pairs up to a density threshold (e.g., switching to dense suffix chunking only when `2 * repeatCount > rowCount`) keeps duplicate-free **and** sparse-duplicate ontologies near zero overhead while bounding dense-duplicate inputs to $4 \times E$ bytes.

---

### P2-2. Non-`computeIfAbsent` collections (`new HashSet<>(0)`) and route-dependent `sharedAnonymousNodes` list caching

1. **`CollectionFactory.createSet()` (`new HashSet<>(0)`) rules ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L336-L353)):**
   `design.md` L336 rightly warns *"Do not treat every collection as a `computeIfAbsent` map"*, but only specifies `computeIfAbsent` rules (`L346–353`).
   Two iterated sets in `OWLRDFConsumer` use `CollectionFactory.createSet()` = `new HashSet<>(0)` (`new HashMap<>(0)` in OpenJDK 25):
   - **`swrlRules`** (iterated in Phase 2 `consumeSWRLRules(swrlRules)` — order affects shared class-expression caching and shared atom-list consumption); and
   - **`ontologyIRIs` / `candidateIRIs`** (`new HashSet<>(ontologyIRIs)`, iterated via `candidateIRIs.iterator().next()` when `firstOntologyIRI` is filtered out and $\ge 2$ candidates survive).

   In OpenJDK 25, `new HashMap<>(0)` initializes `threshold = tableSizeFor(0) = 1`, allocates `1` bucket (`newThr = 0`) on first `putVal` and **immediately resizes to `2` at the end of that first `putVal`** (`++size > threshold`), grows `2 → 4 → 8 → 16…` **after** insertion, and links colliding entries at the **tail** of each bin (not the head!).

2. **`OptimisedListTranslator` `sharedAnonymousNodes` and `getFirstLiteral` ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L298), [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L512-L514)):**
   - `OptimisedListTranslator.translateList(mainNode)` caches/reuses a translated `List` in `sharedAnonymousNodes` **only when `isAnonymousSharedNode(mainNode.toString())` is `true`**:
     - Native `TurtleParser` & `RDFParser` (`AnonymousNodeCheckerImpl`): **`true` only for authored blank nodes** (`_:list` / `rdf:nodeID="list"`), **`false` for generated `(...)` list cells and `false` for named IRIs (`:list`)** (so a second reader of a named-IRI list head `:list` sees an empty consumed list `[]`!).
     - `RioParserImpl` (`RIOAnonymousNodeChecker`): **`true` for all blank nodes** (authored or generated), `false` for named IRIs.
   - Because `sharedAnonymousNodes` is untyped (`Map<IRI, Object>`), if two *different* list translators (e.g. `objectPropertyListTranslator` then `dataPropertyListTranslator`) visit the same shared `_:list`, the second call reuses the first call's cached `List` without running the second `ListItemTranslator`'s role-typing side effect!
   - Also note `OWLRDFConsumer.getFirstLiteral(current)` (`L2186`) performs a non-destructive `.get(subject)` on `listFirstLiteralTripleMap` (unlike `getFirstResource(current, true)` and `getRest(current, true)`, which call `.remove(subject)`).

---

### P2-3. Synonym-mapped unparsed residuals, diagnostic coordinates, and repository governance checklist

1. **Synonyms in `RDFParserMetaData.getUnparsedTriples()` vs JS diagnostics ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L288-L290), [design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L530-L532)):**
   In `OWLRDFConsumer`, `getSynonym` maps predicates and resource objects (never subjects or literal datatypes; `owl:valuesFrom → owl:onClass` even in strict mode, plus DAML+OIL / `owl11:` / `owl2:` / legacy OWL 2 terms in non-strict mode) *before* `handleStreaming` and `addTriple`.
   Consequently, any unparsed triple returned by Java's `RDFParserMetaData.getUnparsedTriples()` exposes **synonym-normalized** predicate/object IRIs, whereas JS diagnostics emit original source terms and first-occurrence source coordinates.
   State both contracts explicitly so `getUnparsedTriples()` parity tests on legacy vocabulary do not conflict with diagnostic tests.
2. **Governance & browser integrity artifacts ([design.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/design.md#L612-L626), [0013-bounded-private-read-models.md](file:///C:/Users/maksy/GitHub/owlapi/docs/adr/0013-bounded-private-read-models.md#L73-L86)):**
   Adding new private runtime modules under `internal/` requires updating [provenance.json](file:///C:/Users/maksy/GitHub/owlapi/docs/provenance/provenance.json), [rights-inventory.json](file:///C:/Users/maksy/GitHub/owlapi/docs/provenance/rights-inventory.json), [reference-import-map.json](file:///C:/Users/maksy/GitHub/owlapi/test/consumers/browser/import-map/reference-import-map.json) (SHA-384 browser import-map integrity), and `governance.test.js` phase-5 module lists.
   Add a row for these package-integrity gates in the migration table.

---

## Decisions & Revisions Recommended Before Sign-Off

1. **Replace the contaminated source-JAR reference in `evidence.md` (P0-1)** with verified `f760b3a4c107c6d5f90f856e5680c39b18af646f` / Maven Central `5.5.1` digests and lock `chooseAndSetOntologyIRI` to released `5.5.1` (without `ontologySubImportIRIs`).
2. **Amend the JVM variability & private blank-node key rules in `design.md` (P0-2)** to:
   - Specify per-syntax private keys (`Turtle`: `"_:genid-nodeid-_:" + stripped`, `RDF/XML`: `"_:genid-nodeid-" + stripped`, `Rio` formats: `"_:genid-nodeid-" + raw`, generated: `"_:genid" + (2147483648 + ordinal)` with `"_:"` excluded from `NCName` splitting); and
   - Cover explicit-reader `NodeID.COUNTER` variation across multi-load JVMs and mid-stream `owl:imports` blank-node allocations.
3. **Decide `TypeAxiomHandler` `lastAddedAxiom == null` behavior on labeled `E6` (P0-3):** either reproduce Java 5.5.1's `IllegalStateException` refusal (mapped to the project's typed parser/consumer error surface) or record an intentional recovery entry in [java-api-parity-decisions.json](file:///C:/Users/maksy/GitHub/owlapi/docs/compatibility/java-api-parity-decisions.json) and adjust [verification.md](file:///C:/Users/maksy/GitHub/owlapi/docs/designs/java-rdf-traversal/verification.md#L128).
4. **Tighten the store, streaming, CP2, `maxAxioms`, and adapter sections in `design.md` (P1-1 through P1-6, P2-1 through P2-3)** with the exact ground-truth behaviors above prior to opening an implementation plan.
