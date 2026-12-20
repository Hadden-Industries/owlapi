# Java RDF handler audit for SLICE-137

The private compatible reader must preserve each handler's actual operands and payload through admission.
On the initial working tree after `d595c84a`, a named `owl:oneOf` and an `owl:hasKey` could remain unparsed.
Their labelled versions could fail because no axiom had been added.
Both released providers produced an axiom in each case.
The [handler matrix](../../../internal/mapping/javaRdfHandlerMatrix.test.js) now checks those operations, the related operand families and the specific JavaScript refusals.

## Evidence and scope

The [research record](../../provenance/provenance.json) is `JAVA-RDF-137-HANDLER-AUDIT` under [ADR 0019](../../adr/0019-java-profile-source-inspection.md).
The source revision is `f760b3a4c107c6d5f90f856e5680c39b18af646f`.
Line numbers below refer to `TripleHandlers.java` in the release's RDF/XML parser package, shared by the tested Turtle routes.
Registration at lines 158–299 and 503–539 determines which callbacks can actually run.
The inherited resource check at 2155–2175 can affect classification before the handler acts.
Streaming starts at 346.
The visits at 462 separate range, general assertions, annotated owners, ordinary statements and inverse axioms.
`OWLRDFConsumer.java` at 728–755 and 1383–1404 separates the last addition from final annotation admission and removal.
The list evidence also uses `OptimisedListTranslator.java` and `Translators.java`.
The latter defines the key and individual readers at 947 and 1010.

The local evidence set `SLICE-137/handler-audit` contains 195 cases across the root (129), `neighbors` (38), `keys` (15) and `markers` (13).
Each group records exact input bytes, public requests, raw output, hashes and the selected runtime in `jvm/`.
The comparison used Eclipse Adoptium 25.0.5.1+2-LTS and the [locked 64-JAR classpath](../../compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json).
Each load uses a fresh manager in its batch.
Explicit Turtle selected `TurtleDocumentFormat` and automatic loading selected `RioTurtleDocumentFormat`.
Both used `loadAnnotationAxioms` true and false.
The private JavaScript comparisons used explicit direct strings and automatic manager streams of seven-byte chunks.
The public JavaScript gate stays inactive.

| Result across 780 paired loads               | Count | Interpretation                                                                                                                           |
| -------------------------------------------- | ----: | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Same observed axioms and unparsed statements |   624 | Compare complete rendered axiom collections including nested annotations and residual triples with consistent blank identity.            |
| Both refuse                                  |     8 | Unanchored labelled class self-equivalence and labelled inverse pair before any last addition. JavaScript uses its reconstruction error. |
| JavaScript requires two distinct members     |    96 | Collapsed disjoint pairs, disjoint lists, disjoint unions and AllDifferent.                                                              |
| JavaScript validates fields more strictly    |    36 | Authored source count, nested target and property checks, and competing collection fields.                                               |
| JavaScript cannot represent a key member     |    16 | Four annotation-only member cases, including a key with a second, representable member.                                                  |

These are development observations of the working tree.
The counts cover axiom and residual outcomes, not manager publication, diagnostics, ontology IDs or profile validation.
The 60 additional loads in `key-members` repeat the 15 key cases to inspect the public member objects.
They contribute no new cases to the table.
The original functional rendering shows empty object and data groups for an annotation-only key.
Inspection of `getPropertyExpressions()` gives one `OWLAnnotationProperty` there and zero members for genuine `rdf:nil`.
For an annotation property and an object property together it gives two members.
Dropping the annotation property would therefore change the model.

## Handler decisions

The probe identifiers name the input families in the evidence set.
The suffix `-label` adds an axiom owner carrying `rdfs:label "hi"`.
The label belongs to the represented axiom unless the row states otherwise.
Logical annotations survive disabling standalone annotation axioms.

| Handler and release lines                                                                | Discriminator                                                  | Observed outcome and JavaScript decision                                                                                                                        |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Class, datatype, individual and property declarations, 2285, 2474–2535, 2642, 2780, 2838 | `decl`, `declaration-label`, `classes`                         | All six named declarations survive. Reifying a class declaration replaces the bare declaration. Lax RDFS class gives an OWL class.                              |
| Declared-as and deprecated types, 1272, 2536–2562                                        | `legacy`                                                       | The class declaration remains when both deprecation assertions are disabled.                                                                                    |
| RDF list, property and legacy data markers, 2506, 2630, 2824                             | `markers/passive`                                              | List and property markers alone contribute no axiom. The named data-range marker produces a datatype declaration.                                               |
| Ontology property, 2809                                                                  | `markers/classes`                                              | The ontology property yields an annotation-property declaration.                                                                                                |
| Ontology and version, 2133, 2796                                                         | `neighbors/version`                                            | No axiom or residual for the header and version pair. ID selection remains a manager check.                                                                     |
| Class assertion, 2088                                                                    | `assert-class`, `class-assertion`                              | The same IRI can occupy class and individual positions. Preserve both typed terms.                                                                              |
| Subclass, 1973                                                                           | `sub`, `sub-blank`                                             | Named streaming and structurally equal complement operands preserve two positions, including on labelled redispatch.                                            |
| Class equivalence, 1373                                                                  | `class`, `eq-blank`, `eq`                                      | Class evidence allows a singleton, including equal distinct blank constructions. A bare untyped self-link remains unparsed.                                     |
| Datatype definition, 1373                                                                | `neighbors/datatype`                                           | The datatype reading keeps its two roles even for a self-link.                                                                                                  |
| Named intersection and union, 547, 1588, 2120                                            | `1-intersection`, `2-union`, `markers/unionOf`                 | Two labels still give one bare equivalence. Equal list values keep the Boolean wrapper.                                                                         |
| Named complement, 547, 1229                                                              | `2-complement`                                                 | Both redispatches retain a single bare equivalence.                                                                                                             |
| Named enumeration, 547, 1720                                                             | `enum`, `enum-distinct`, `obj-literal`                         | Translate the actual list to individuals, omit literals and retain one bare equivalence even with a label.                                                      |
| Datatype complement and enumeration, 1248, 1449                                          | `data-complement`, `data-one`, `data-cells`                    | Preserve the complement and distinct literals. Equal literals normalize to one.                                                                                 |
| Datatype Booleans, 1588, 2120                                                            | `data-union`, `data-inter`, `data-bool`                        | Equal datatypes or equal complement expressions keep one member of the requested wrapper. The unsupported supplied-factory case remains explicit.               |
| Existential and universal restrictions, 1142, 1945                                       | `some`, `all`                                                  | The selected property and class remain operands of the corresponding quantified expression.                                                                     |
| Restriction and property selection, 1702, 2876, 3033                                     | `value`, `markers/self`                                        | Resource value and legacy self yield distinct typed constructors. A declared handler class alone does not establish registration.                               |
| Qualified class and data slots, 1656, 1679                                               | `1-onClass`, `1-onDataRange`                                   | With live value b and represented value a, the labelled assertion names a. No pending slot remains.                                                             |
| Class disjointness, 1344                                                                 | `dis`, `dis-blank`                                             | Java rewrites the collapsed class pair. JavaScript refuses with observed one before the factory.                                                                |
| Disjoint union, 1315                                                                     | `2-disjoint-union`, `du`                                       | Two labelled variants survive without a bare base. Collapsed members fail the JavaScript minimum.                                                               |
| Individual equality and difference, 1297, 1927                                           | `same`, `different`, `markers/sameAs`, `markers/differentFrom` | Preserve a native singleton from two input positions, including a repeated anonymous individual. Reification replaces the bare survivor.                        |
| Subproperty, 2017                                                                        | `subp`, `subp-data`, `annotation-sub`, `sub-inverse-equal`     | Preserve both endpoints. A dual-role pair gives one object reading.                                                                                             |
| Equivalent properties, 1423                                                              | `eqp-dual-label`, `inverse-equal`                              | Both logical readings receive the label. Equal inverse constructions normalize to one property.                                                                 |
| Disjoint properties, 1755                                                                | `disp-dual-label`, `disjoint-inverse-equal`                    | Data takes the label and object stays bare. A repeated member triggers the JavaScript minimum in either category.                                               |
| Functional property, 2563                                                                | `functional-label`                                             | Object takes the label and data stays bare. The later bare addition matters to replacement.                                                                     |
| Inverse-functional, symmetric and transitive, 2587, 3048, 3073                           | Each named characteristic with a label                         | The object property declaration and labelled characteristic both survive.                                                                                       |
| Asymmetric, irreflexive and reflexive, 2302, 2609, 2855                                  | Each named characteristic with a label                         | The labelled characteristic survives without an extra declaration in these inputs.                                                                              |
| Inverse property, 1618                                                                   | `inverse-label`, `inverse-inverse-equal`                       | The final inverse visit preserves both positions. Reifying the declared self-edge leaves the inverse axiom bare.                                                |
| Domain and range, 1789, 1838                                                             | `domain-obj`, `range-data`, `domain-ann`, `range-ann`          | Preserve the actual reading and its label. Only standalone annotation operations disappear when disabled.                                                       |
| Object and data assertions, 1023, 1077                                                   | `assert-obj`, `assert-data`, `object-assertion`                | Both the resource and literal branch preserve the reified label and remove the unlabelled assertion.                                                            |
| Resource and literal annotations, 938, 981                                               | `assert-ann`, `legacy-assertion`, `legacy`                     | Publication can be disabled while the handled triples remain consumed.                                                                                          |
| Property chains, 1733                                                                    | `chain`                                                        | Keep both occurrences in order, and keep the label on redispatch.                                                                                               |
| Keys, 1491                                                                               | `key`, `key-object`, `key-dual`, `key-distinct`                | Untyped members read as data. Object takes precedence on dual membership. Retain the selected sets and label.                                                   |
| Key member translation, `Translators.java` 947                                           | `single`, `mixed`, `empty`, `literal`                          | Skip a literal. Accept the genuinely empty key. Refuse an annotation-only member with its predicate and object instead of returning a partial key.              |
| Resource and literal first, rest, 1449, 1473, 1907                                       | `chain`, `key`, `enum`, `data-cells`                           | Charge physical cells independently of the final set size. Both duplicate cells count toward the list limit.                                                    |
| AllDifferent, 2178                                                                       | `7-different`, `10-both`                                       | A repeated member violates the JS minimum. Competing collection fields require a count error before selection.                                                  |
| AllDisjointClasses and AllDisjointProperties, 2217, 2246                                 | `adc`, `adp`, `adp-data`                                       | Apply the distinct minimum after typed translation, including independently constructed equal expressions.                                                      |
| Legacy and ordinary negative assertions, 2658, 2710                                      | `legacy-negative`, `neg-obj`, `neg-data`, `11-source`          | Preserve the selected resource or literal target. Refuse multiple distinct authored sources in JavaScript.                                                      |
| Axiom and reifier fields, 1172–1228, 2323                                                | `4-named`, `4-blank`, `3-legacy`, `3-negative`                 | Authored identity proves the base and field count. Converted dispatch can yield bare DAML and labelled OWL subclasses together.                                 |
| Nested annotation, 2273 and `OWLRDFConsumer.java` 1748–1795                              | `7-hi`, `7-other`, `2-only`, `2-both`                          | A matching label gets the inner comment. A visited nonmatch can consume the comment without attaching it. Converted owner identity governs ordinary attachment. |
| SWRL registration, 2890–3032                                                             | `neighbors/swrl`                                               | Empty body and head yield one rule. The separate scoped reader checks member types and ownership.                                                               |

Import fetching and manager registration are outside this handler experiment.
Use the [manager cases](verification.md) for the import closure and registration guarantees.
The [implementation plan](../../plans/2026-12-15-java-rdf-traversal-implementation-plan.md) retains the activation and supplied-factory holds.

## Reproduce the checks

Run `npm test -- --runInBand --runTestsByPath internal/mapping/javaRdfHandlerMatrix.test.js`.
Use the same [prefix block](../../../test/fixtures/javaRdfTraversal.js), document IRI `urn:roles:document`, unmodified released manager and public `StringDocumentSource` for the JVM comparison.
Set the syntax to Turtle for the explicit route and omit it for the automatic route.
Check the selected format, axiom set including annotation ownership and `getUnparsedTriples()` for each setting.
For keys inspect every member's kind as well as the rendered form.
For the labelled case append a fresh `owl:Axiom` with the exact source, property and target and a string label.
For the two-variant control use two distinct owners with labels `hi` and `second`.

The JavaScript matrix checks source arity and both RDF writers on native singleton families.
An unsupported factory must reject the equal pair without being replaced by a native factory.
The [representation tests](../../../internal/mapping/javaRdf137Representation.test.js) also check refusal before sink access when readback would lose a singleton.
The [settlement tests](../../../internal/mapping/javaRdfAxiomSettlement.test.js) cover the corresponding owner orders and replacement effects.
