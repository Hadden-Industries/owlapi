# Evidence for Java-compatible RDF traversal

[Design](design.md) · [Acceptance cases](verification.md)

**Research and local comparisons, 15 December 2026.**
The product requirement fixes the reference at released Java OWLAPI 5.5.1.
How much of that behavior can existing OwlAPI JavaScript code reproduce in Node and browsers?
No dependency was installed or proposed for distribution.

## What was measured

A small offline characterization used unmodified released classes on the repository's [ordered execution classpath](../../compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json).
All 64 JARs were checked for length and SHA-256.
No remote imports were required.
JS observations used the signed source `04c74ee34fabc7aa26cd69a3724b57ecada40119`, Node 26.15.0, Windows x64, the public manager and the Java profile.
These are comparison results.
They are not qualification of a new implementation.

| Binding                                                                                                 | Value                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream                                                                                                | [Release commit](https://github.com/owlcs/owlapi/tree/f760b3a4c107c6d5f90f856e5680c39b18af646f) and [Maven distribution](https://central.sonatype.com/artifact/net.sourceforge.owlapi/owlapi-distribution/5.5.1) |
| Java dependency lock digest                                                                             | `53caf8d60ad073dc9485df59d67abd250c61a56a35cab7851c9ab1c88ab26374`                                                                                                                                               |
| Loaded distribution digest                                                                              | `747b1a5269fee2992487dcde946f16dfbc14aa458d50854994a0485cf263ce07`                                                                                                                                               |
| Version string from that JAR                                                                            | `5.5.1.2024-09-07T21:41:32Z`                                                                                                                                                                                     |
| Runtime measured here                                                                                   | Temurin `25.0.5.1+2-LTS`, source revision `1513e3f76ff3` recorded by the installation                                                                                                                            |
| Runtime in the [qualification manifest](../../compatibility/profiles/java-owlapi-5.5.1/provenance.json) | Temurin `25.0.4.1+1-LTS`. No equivalence to the measured update is assumed.                                                                                                                                      |
| Local parser source JAR used to check handler methods                                                   | `owlapi-parsers-5.5.1-sources.jar`, SHA-256 `6c57e6da5ccd0d0f1281a970af1f452562d12cc166fb89daeac419db80be1087`                                                                                                   |
| Local JDK source used to check map behavior                                                             | `java.base/java/util/HashMap.java` in the measured installation's source archive, SHA-256 `f3f1d144fdd482730280697ebd94971cfff0480e6016dd5c7e46c47f4b9e3d44`                                                     |

An exact string check for `5.5.1` alone rejected this distribution.
Both the class origin and artifact digest were verified before using the timestamp-qualified version string.
Keep the existing [comparison driver](../../../util/owlapi-reference/RunRdfConsumerContract.java) and frozen historical evidence intact.
Reuse its observation pattern in a fresh edition with the complete version, digest and actual loaded classes.
Do not weaken the existing verifier to a prefix match.

## Automatic and explicit Turtle take different routes

The experiment held the input bytes and source IRI constant.
It used a fresh manager per load, default non-strict settings and a string source with a null MIME type.
For the automatic route the source format was null.
For the explicit route it was a new `TurtleDocumentFormat`.
The two returned format classes were `org.semanticweb.owlapi.formats.RioTurtleDocumentFormat` and `org.semanticweb.owlapi.formats.TurtleDocumentFormat`, respectively.

Four fresh JVM processes each ran 50 loads.
In each process the first three inputs below ran six times per route.
Seven controls ran once per route.
For each of 200 loads, record the input digest, returned format class, sorted full axioms and sorted pending triples.
The three variable inputs always returned three axioms and zero pending triples.
Counts alone hid different logical models.

| Input                                    | Automatic, 24 loads each                    | Explicit Turtle, 24 loads each | JavaScript at the signed checkpoint |
| ---------------------------------------- | ------------------------------------------- | ------------------------------ | ----------------------------------- |
| E7, domain reifier x and chain reifier y | 10 data domains and 14 object domains       | 24 data domains                | Object domain                       |
| E7, labels exchanged                     | 9 data domains and 15 object domains        | 24 object domains              | Object domain                       |
| E8, two overlapping disjoint lists       | 16 mixed pairs and 8 pairs of object axioms | 24 mixed pairs                 | Two object axioms                   |

The per-process counts for the first alternative in the automatic column were `2,1,5,2`, `1,2,3,3` and `4,2,4,6`.
There was variation **within** a JVM process as well as across processes.
These frequencies do not estimate a probability distribution or identify an acceptable majority answer.

The controls included both grouped bodies, the class-first neighbor and the detached annotated chain.
The others were J8 (named functional reifier), J9 (two disjoint lists) and J10 (repeated range).
For each control the observations were stable across the eight JVM loads.
The JS check used four forms for each of thirteen inputs, including the duplicate variations below.
Automatic and specified Turtle with strings and seven-byte streams agreed on each JS result.
That check established JS repeatability for these inputs.
The table shows where the JS reading differs from Java.

### How to reproduce the variable cases

Use the [common prefixes and fixture syntax](verification.md#fixture-notation) and the source IRI `urn:roles:document`.
The domain and chain reifiers in E7 refer to the **same list head** as the asserted chain.
Exchange only x and y for the second variation.

```turtle
:q rdfs:range xsd:string .
_:list rdf:first :q; rdf:rest (:p) .
:z owl:propertyChainAxiom _:list .
:q rdfs:domain :a .
_:x a owl:Axiom; owl:annotatedSource :q; owl:annotatedProperty rdfs:domain;
    owl:annotatedTarget :a; rdfs:label "hi" .
_:y a owl:Axiom; owl:annotatedSource :z; owl:annotatedProperty owl:propertyChainAxiom;
    owl:annotatedTarget _:list; rdfs:label "test" .
```

E8 shares exactly one property across two lists.

```turtle
:r a owl:ObjectProperty .
_:y a owl:AllDisjointProperties; owl:members (:r :q) .
_:x a owl:AllDisjointProperties; owl:members (:q :p) .
```

Use UTF-8 without a BOM.
Keep all five prefix lines in the stated order, LF after each and no blank separator.
Collapse the whitespace between body tokens to one ASCII space, retaining punctuation and spelling.
Use a single trailing space before the final LF on E7 and no trailing space on E8.
Check the three SHA-256 values before using the prior observations.

| Input | SHA-256                                                            |
| ----- | ------------------------------------------------------------------ |
| E7 xy | `3fd94b4e977d1a9089b18884ffc579ee880cfa9e79d6664acb0ca532935773fa` |
| E7 yx | `7e104f93141f4463210547cc07fd9bf96939ad0f272a140c1611ecaff8db2694` |
| E8    | `66363417ce9c6ebc48d857712125e7a07b54462666c90267f03b2cd237dc6425` |

For each call construct a fresh `OWLManager.createOWLOntologyManager()`, call `loadOntologyFromOntologyDocument(new StringDocumentSource(text, IRI.create("urn:roles:document"), format, null))`, and read the concrete class of `manager.getOntologyFormat(ontology)`.
Read the local axioms and `RDFParserMetaData.getUnparsedTriples()`.
Retain the full values for every invocation.
Also record ontology annotations, imports, IDs, limits and failure effects per the [protocol](verification.md#comparison-protocol).
Run the two routes alternately, automatic first.
Reproduce the distinction between stable and varying results.
The exact frequencies need not recur.

### What the results support

The [Java ontology factory](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/impl/src/main/java/uk/ac/manchester/cs/owl/owlapi/OWLOntologyFactoryImpl.java) selects parsers according to the supplied source and factory collection.
The [native Turtle reader](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/turtle/parser/TurtleParser.java) constructs identifiers via [NodeID](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/api/src/main/java/org/semanticweb/owlapi/model/NodeID.java).
The [Rio adapter](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/rio/src/main/java/org/semanticweb/owlapi/rio/RioOWLRDFConsumerAdapter.java) uses identifiers received from RDF4J.
The locked [RDF4J 5.0.2 parser](https://github.com/eclipse-rdf4j/rdf4j/blob/5.0.2/core/rio/api/src/main/java/org/eclipse/rdf4j/rio/helpers/AbstractRDFParser.java) has a path that prefixes input labels with a unique value unless IDs are preserved.

Different internal keys can change map traversal and hence the order of role contributions.
That is a source-supported mechanism.
The experiment observed format classes and outputs.
It did not capture the internal keys or prove that one mechanism explains all variation.
Next, trace events and pending order together.
Keep declarations, blank-node sharing and input bytes unchanged.
Distinguish parse-time labels, Java comparison keys and outward JS blank-node identities.

[RDF Dataset Canonicalization](https://www.w3.org/TR/rdf-canon/) can help compare RDF graphs.
It cannot recover statement repeats or Java dispatch history.
Renaming nodes before traversal would change the very observation under study.
Compare blanks by a consistent scope-preserving bijection after constructing the result.
A data domain and an object domain remain different even if all blank nodes correspond.

## One duplicate changes a logical axiom

The following example isolates J10.
Start with `:q a owl:FunctionalProperty .` and `:z owl:propertyChainAxiom (:q :p) .`.
Append one `rdfs:range :C` statement for each of `:f0` through `:f10` in numeric order.
Vary only the final occurrence.

| Final occurrence                    | Java source count | Java local axioms | Java pending statements | JS source count and result on `04c74ee3` |
| ----------------------------------- | ----------------: | ----------------: | ----------------------- | ---------------------------------------- |
| None                                |                19 |                12 | q's functional type     | 17, 12 axioms and the pending type       |
| Repeat the range of f2              |                20 |                13 | None                    | 18, 12 axioms and the pending type       |
| Immediately repeat the range of f10 |                20 |                13 | None                    | 18, 12 axioms and the pending type       |
| Repeat the functional type of q     |                20 |                13 | None                    | 18, 12 axioms and the pending type       |

Both Java routes agreed on all four conditions in eight additional loads.
The thirteenth axiom is `FunctionalObjectProperty(q)`.
JS did count the extra occurrence.
Its selected history was insufficient to use it for dispatch.
Java's list syntaxes also contribute two list-type events in this example.
The [native Turtle collection reader](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/turtle/parser/TurtleParser.java) emits a type for each cell.
[RioParserImpl](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/rio/src/main/java/org/semanticweb/owlapi/rio/RioParserImpl.java) can synthesize one on encountering first or rest.
The two-count difference must remain visible in qualification.
Do not fabricate extra JS input triples to close it.

A separate public Java collection experiment used `HashMap<IRI, LinkedHashSet<String>>` with `IRI.create("urn:roles:" + localName)`.
For q, z, then f0 through f10, call `computeIfAbsent` and add a single fixed string.
Call the same operation again on f2.
The set insertion returned false.
Subject count remained 13.
Iteration nevertheless changed from q before z to z before q.

| Local name | Java IRI hash | Bucket at 16 | Bucket at 32 |
| ---------- | ------------: | -----------: | -----------: |
| q          |     332144567 |           11 |           27 |
| a          |     332144551 |           11 |           11 |
| z          |     332144576 |           12 |           12 |
| h          |     332144558 |            2 |            2 |
| f          |     332144556 |            0 |            0 |

The [OWLAPI collection factory](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/api/src/main/java/org/semanticweb/owlapi/util/CollectionFactory.java) supplies the map and linked set.
[IRI.hashCode](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/api/src/main/java/org/semanticweb/owlapi/model/IRI.java) combines two string hashes.
[OpenJDK 25 HashMap](https://github.com/openjdk/jdk/blob/jdk-25%2B36/src/java.base/share/classes/java/util/HashMap.java) checks capacity before a `computeIfAbsent` lookup.
The measured installation's source confirms the same ordinary growth and head-insertion rules.
[LinkedHashSet](https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/LinkedHashSet.html) preserves the order of an already present value.
Removing the ranges in Java's first sweep can still leave q and z in a different relative order.
A graph-size check or final sort cannot recover that history.

## Reuse and adaptation decision

The search followed the consumer backward from the Java-compatible property and annotation handlers.
The criteria were occurrence history, Java ordering, typed construction, browser support and observable manager effects.
External candidates were assessed from their published material.
They were not installed, benchmarked or cleared for adoption.

| Candidate                                                                                                                                         | What is reusable                                                                                                                              | Why it does or does not own traversal                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Current JS reader and compact graph                                                                                                               | Graph admission, terms, source locations, indexed and selected views, execution controls, declaration/import discovery and typed constructors | Selected. Extend the occurrence interface and replace the independent Java order guesses. The Java-only flag and graph projection are the narrowest place that still has the missing information.                                                                                                                                                      |
| Released Java 5.5.1                                                                                                                               | Handler registrations, phase transitions, typed matching behavior and independent public outcomes                                             | Selected as a development oracle. A runtime JVM or service would introduce another distribution, change the Node/browser deployment and duplicate manager ownership.                                                                                                                                                                                   |
| [RDF/JS streams](https://rdf.js.org/stream-spec/) and [N3.js](https://github.com/rdfjs/N3.js)                                                     | Streamed term events and a comparison reader. The repository pins N3 2.13.12 for development.                                                 | Use the existing provider seam. A [DatasetCore](https://rdf.js.org/dataset-spec/) is unordered and cannot itself promise Java insertion history. An RDF reasoner cannot infer a missed resource lookup.                                                                                                                                                |
| [Horned-OWL](https://github.com/phillord/horned-owl) and [Oxigraph JS](https://github.com/oxigraph/oxigraph/tree/main/js)                         | Independent OWL/RDF tools, useful for syntax or structural cross-checks within their supported models                                         | The inspected interfaces do not provide OWLAPI 5.5.1's handler sequence, application callbacks and residual metadata. Replacing the whole mapper would still require the compatibility layer.                                                                                                                                                          |
| [TeaVM](https://teavm.org/docs/intro/overview.html) or [J2CL](https://github.com/google/j2cl/blob/master/jre/java/java/util/AbstractHashMap.java) | Possible experiments to reuse portions of a Java implementation                                                                               | Java-to-JS compilation does not bind OpenJDK collection behavior. [TeaVM's own map](https://github.com/konsoletyper/teavm/blob/master/classlib/src/main/java/org/teavm/classlib/java/util/THashMap.java) and J2CL's maps have their own implementations. Reflection, service loading, resources, package size and foreign effects still require proof. |
| Native JS Map and Set, or direct JDK implementation reuse                                                                                         | JS lookup and leaf insertion order are useful. A real JDK map makes a strong independent verifier.                                            | [ECMAScript keyed collections](https://tc39.es/ecma262/multipage/keyed-collections.html) do not supply the JVM's bucket order. Keep the order-specific work in one private implementation. Do not copy JDK source as a shortcut.                                                                                                                       |

### Which interface to choose

- A precomputed operation list simplifies the caller.
  It cannot predict a failed reifier, a destructive list read or a later retry.
  Use precomputation only for immutable coordinates and indexes.
- A generated registry exposes omissions and matcher drift.
  Compare effective keys, overwrite behavior, ordered general handlers and guarded registrations in development.
  Generating implementation bodies would need a separate translation and licensing decision.
  A registration list cannot express the side effects of a declining handler.
- **Selected** — a document-local interpreter with ordered handlers, live stores and constructor feedback.
  The manager sees one result.
  Removing this module would force callers to know the timing of imports, lists, annotations and retries.
  Keeping it local makes the interface useful for direct, manager, streamed and browser callers.

### Source and rights constraints

Read the exact implementation methods in [TripleHandlers](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/TripleHandlers.java), [OWLRDFConsumer](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/OWLRDFConsumer.java), [Translators](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/Translators.java) and [OptimisedListTranslator](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/parsers/src/main/java/org/semanticweb/owlapi/rdf/rdfxml/parser/OptimisedListTranslator.java).
The Maven source JAR and repository tag need not have identical line offsets.
Use the actual released artifacts as the comparison authority.

| Question                                                    | Inspect in the released reader                                                                                                           |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Which inputs are streaming actions, slots or pending roots? | Handler registration, both `handleStreaming` overloads, `setupSinglePredicateMaps`, both `addTriple` overloads                           |
| What changes during iteration?                              | `iterateResources`, `iterateLiterals`, `getResourceObject`, membership tests with consume enabled, `mopUp`                               |
| Which role wins at this use?                                | `inferTypes`, `TPSomeValuesFromHandler`, `TPSubPropertyOfHandler`, domain, range and functional handlers, ordered expression translators |
| When is an owner effective?                                 | `consumeAnnotatedAxioms`, `TypeAxiomHandler`, `TypeAllDisjointPropertiesHandler`, list item translators and shared-node caches           |
| What becomes observable?                                    | `GTPAnnotationResourceTripleHandler`, `endModel`, `addAxiom`, scheduled removals and `chooseAndSetOntologyIRI`                           |

The repository's [material inventory](../../provenance/third-party-material.json) records specific grants and provenance for existing material.
It does not by itself clear additional implementation bodies.
The inspected OWLAPI files carry dual-license notices including an [Apache 2.0 option](https://www.apache.org/licenses/LICENSE-2.0).
[OpenJDK's source terms](https://github.com/openjdk/jdk/blob/jdk-25%2B36/LICENSE) are separate.
The proposed distribution adds no third-party implementation or runtime.
Before adopting code, generated tables, binaries or a library, reassess the exact artifact and applicable release.
Verify notices, rights, browser support and package impact before incorporation.
Keep the package's existing human review gate.
