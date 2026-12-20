# RDF parser metadata and consumer compatibility

This contract implements the [bounded consumer plan](../plans/2026-10-02-rdf-consumer-compatibility.md) within the Java OWLAPI surface.
Record the manager's [behavior profile](behavior-profiles.md) alongside each document's metadata.
The [accessor table](#public-access) describes `normative-v1`.
It counts distinct triples after graph selection or merging and reports the observed explicit headers.

For `java-owlapi-5.5.1`, `getTripleCount()` counts source statement occurrences before graph projection and deduplication.
An identical statement can count twice even when the ontology contains only one axiom.
The Java profile reports `PARSED_ONE_HEADER` even for zero or multiple explicit ontology headers and returns an empty `getGuessedDeclarations()` collection.
Neither accessor tells you which roles the reader used to reconstruct an axiom.
The independently replayed `ObserveParserSelection` rows and [parser selection tests](../../model/behaviorParserSelection.test.js) bind these results.
Existing `strict`, `compatible` and `preserve` modes remain distinct.

## Public access

```js
const graph = await manager.loadOntologyGraphFromOntologyDocument(source, {
  parsingMode: "compatible",
  collectWarnings: true,
});
for (const { ontology, context } of graph.documents) {
  const format = manager.getOntologyFormat(ontology);
  const metadata = format.getOntologyLoaderMetaData();
  if (metadata) {
    console.log(context.documentIRI, metadata.getHeaderState());
    console.log(metadata.getUnparsedTriples());
    console.log(metadata.getGuessedDeclarations());
  }
}
```

`RDFParserMetaData` and `RDFOntologyHeaderStatus` are exported through the package root and `/io`.
`getOntologyFormat` accepts only an ontology owned by that manager, returning its loaded format or `undefined` for a programmatically created ontology.
Non-RDF formats normally have no loader metadata.
Loaded RDF formats are immutable per-document copies.

Compare `format.key` to a registry format's key; reference equality with the shared `OWLDocumentFormats` constants is no longer a format-selection test.
Selected format parameters remain available.
`withOntologyLoaderMetaData(metadata)` is the copying counterpart to Java's mutating setter; `withParameter` retains historical loader metadata.
A real RDF parse replaces caller-supplied loader metadata with its own result.

| Accessor                   | JavaScript result and meaning                                                                                                                                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `getTripleCount()`         | Number of unique triples in the selected or explicitly merged reconstruction graph. It does not count duplicate source occurrences or quads excluded by graph selection.                                                                                                                                                                   |
| `getHeaderState()`         | One of `PARSED_ZERO_HEADERS`, `PARSED_ONE_HEADER`, `PARSED_MULTIPLE_HEADERS`, counting distinct explicit `rdf:type owl:Ontology` subjects in that graph.                                                                                                                                                                                   |
| `getUnparsedTriples()`     | Frozen array of frozen `{subject, predicate, object}` records. Each term has `termType` and `value`; a literal also has `language` and `datatype: {termType: "NamedNode", value}`, and optionally `direction`. Exact lexical strings survive. These are RDF/JS-shaped data records, not Java RDFTriple wrappers or live RDF datasets.      |
| `getGuessedDeclarations()` | Frozen array of `{iri: IRI, entityType: OWLObjectKind}` records for entity roles used in the reconstructed document without explicit local/imported declarations or built-in status. Unused imported roles are excluded. This is the JavaScript counterpart to Java's Class-valued multimap and does not itself create declaration axioms. |

For JSON-LD, `maxQuads` counts each provider-produced statement before retention, including list statements and occurrences later filtered or deduplicated.
Java metadata counts well-formed emitted occurrences.
Normative metadata counts distinct triples in the selected reconstruction graph.
The emission ceiling applies after JSON-LD expansion and node-map creation.

Blank-node identifiers belong to the containing document metadata.
Keep that association when copying records into a consumer model; matching labels from separate documents are not an identity guarantee.
Metadata survives `collectWarnings: false`; optional explanatory diagnostics do not.

## Reading the Java profile's unparsed triples

In compatible mode, `getUnparsedTriples()` reports the ordinary statements still pending after the Java reader's final passes.
Resource objects precede literals in this snapshot.
The reader can consume a statement without emitting an axiom, and a field such as `owl:someValuesFrom` can occupy a constructor slot outside the ordinary statements.
For example, when only `:p` is declared as an object property, an unmatched `:p owl:equivalentProperty :q` can remain as one triple even after the reader has handled its reifier.

The snapshot uses recognized vocabulary aliases in their canonical form for predicates and resource objects.
A pending literal retains its selected source spelling, language and datatype.
The optional `RDF_UNCONSUMED_TRIPLE` and `RDF_UNCONSUMED_OWL_TRIPLE` diagnostics identify the original selected terms and the first applicable source location when available.
A merged graph can leave the position ambiguous.
Use the metadata for the pending terms even when warning collection or annotation-axiom loading is disabled.

## Interpretation and imports

When multiple explicit headers compete, both JavaScript profiles in compatible mode prefer a named header matching the embedded base, then one matching the retrieval IRI.
Otherwise the reader compares candidate name lengths and breaks ties by Unicode code point.
The `RDF_MULTIPLE_ONTOLOGY_HEADERS` diagnostic includes `candidateOntologyIRIs`, `selectedOntologyIRI`, `observed` and `severity`.
For blank headers from the bundled Turtle-family and RDF/XML readers, the candidate name is the authored label or a local generated ordinal prefixed with zero.
A named header wins a tie with a blank header.
If an authored blank label matches a generated ordinal, the generated header wins that tie.
All IRI-valued `owl:imports` statements participate in ordinary manager discovery and recursive loading, including secondary headers and headerless import statements, as in Java's imports handler.

Resolver authorization, graph selection, import limits and cancellation apply to both profiles.
The normative manager publishes a complete graph atomically.
The Java manager publishes per document, so a failed root can leave successfully loaded imports available for a retry.
Selected-header annotations belong to the ontology, while declared secondary-header annotations remain annotation assertions with their subject.
The pinned Java parser can instead combine annotations from multiple headers.
The [header examples](../../internal/mapping/javaRdfManagerHeaders.test.js) distinguish this JavaScript choice from filtering possible ontology IDs derived from imports.

Non-IRI imports outside the selected header remain unparsed, while malformed selected-header imports still fail.
The Java oracle can treat a secondary-header literal import as an annotation.

In Java compatible mode the manager discovers dependencies before reconstruction.
The reader sees a loaded dependency's signature at the corresponding import statement.
An authorization recheck when publishing the completed imports need not fetch the dependency again.
Direct translation skips discovery and can start with declarations supplied by the caller.

Compatible property-category selection retains its existing diagnostics, including `declaredCategories`, `resolvedCategory` and `evidence` for `RDF_PROPERTY_CATEGORY_PUNNING`.
Explicit declarations remain structural axioms even when interpretation selects a role for a use.
In the Java profile these diagnostic fields cannot predict every subsequent use of a property.
Consult the [ordered reader and property normalization rules](behavior-profiles.md#java-compatible-rdf-reading) when comparing the returned axioms.
Preserve mode still rejects unresolved multi-role uses.

In normative compatible mode, inverse links and object-only characteristics seed otherwise untyped properties before connected-property propagation and axiom reconstruction.
Existing recovery of explicit `rdf:Property` remains unchanged.
Range-only predicates retain existing annotation recovery or remain unparsed.

## Resolving competing property roles in preserve mode

The order of RDF statements cannot justify choosing between a functional object property and a functional data property.
Both kinds of property take a class as their domain.
Their ranges differ, so a range inferred from a disputed choice cannot settle that same choice.
When equally supported fillers disagree, an independently typed named range or equivalent term can resolve the tie.
Subproperties and equivalent properties must also agree with the independently supported category of their connected properties.

An application can receive `OWL_SYNTAX_ERROR` with reason `RDF_AMBIGUOUS_PROPERTY_ROLE` when independent class and datatype evidence leaves a use unresolved.
Declare the intended property category where the source establishes it, and check the source assessment after loading.
For example, declaring `owl:onProperty` and `owl:someValuesFrom` as ordinary object properties can leave their assertions available for inspection while the profile reports `RESERVED_ENTITY_IRI`.
Loading such a graph does not establish OWL 2 DL conformance.

These recovery rules belong to the [source-preserving loader](canonical-vowl-prerequisites.md#source-preserving-loading).
The [RDF graph model](https://www.w3.org/TR/rdf11-concepts/#section-rdf-graph) defines a set of triples.
The [OWL 2 mapping](https://www.w3.org/TR/owl2-mapping-to-rdf/#Mapping_from_RDF_Graphs_to_the_Structural_Specification) and [OWL 2 DL typing constraints](https://www.w3.org/TR/owl2-syntax/#Typing_Constraints) distinguish the structural categories used in reconstruction.

## Lifetime and limits

Metadata describes a completed parse.
Ontology mutation does not rewrite it or make it evidence that the new revision is source-preserving.
Use the existing private-authority-backed `OWL2DLProfile.checkOntology(ontology, {sourceAssessment: true})` for its separately documented assessment and stale/unverified outcomes.
Caller-constructed metadata confers no source-evidence authority.

An empty unparsed-triple array does not prove losslessness: consumed statements may have undergone a documented compatibility interpretation, annotations may have been disabled, graph selection may exclude content, and RDF dataset parsing deduplicates identical statements.

There is no assertion-to-axiom provenance ledger, duplicate-occurrence record, raw byte archive or automatic edit qualification in this API.
VOWL owns acquired source retention, source-to-view accounting, projection, edit/admission policy and canonical artifacts.
It must qualify or withhold stronger claims where its evidence is incomplete.

A strict OWL 2 DL violation is not a universal visualization failure: `xsd:time` and custom datatype literals can parse while the profile or lexical-space assessment remains invalid or unverified.
Known ill-typed supported literals remain distinguishable from unsupported lexical validation.

## Java characterization and maintained evidence

The project-owned `util/owlapi-reference/RunRdfConsumerContract.java` runs offline against the pinned Java 5.5.1 oracle.
For its minimized inverse/functional case, Java emits exactly the inverse, functional, domain and range object-property axioms tested through the JavaScript public manager.
For its two-header case, Java records both imports.
These expectations are independently specified in `model/rdfConsumerCompatibility.test.js`.

The oracle also reports `PARSED_ONE_HEADER` for zero- and multiple-header documents.
The normative profile deliberately reports the observed explicit-header state; the Java profile now preserves the released constant value.
Java's handling of an unknown blank-node predicate and multi-header annotations differs from the existing JavaScript policy; those observations do not authorize a broad parser reinterpretation.

`io/rdfParserMetaData.test.js` covers exact literal terms, immutable defensive copies, disabled warnings, per-document metadata, selected graphs, foreign-manager rejection and historical lifetime.
Existing parser and profile suites continue to define strict/preserve, datatype and resource boundaries.
These library results do not replace the consumer's full-closure application qualification or authorize an npm release.
