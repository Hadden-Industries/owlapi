<!-- registry-sha256: 4c3544431cca65c3be3039fb2d5d8ce738e024864c9daeb2b4e0a9c771430894 -->

# owlapi API reference

Import paths use the [npm alias from the installation guide](README.md#install).

- [Create an ontology manager](#owlmanager) or [load and save an ontology](#owlontologymanager).
- [Construct OWL entities and axioms](#owldatafactory).
- [Choose a document format](#owldocumentformats) or [configure RDF/XML output](docs/compatibility/rdfxml-writer-configuration.md).
- [Check an OWL 2 DL profile](#owl2dlprofile).
- [Find the JavaScript equivalent of a Java type](docs/compatibility/java-api-surface.md#public-bindings).
- [Compare measured Java and JavaScript behavior, timing and memory](README.md#compare-java-and-javascript).

API reference for `@hadden-industries/owlapi` 0.1.0. It reflects the [compatibility registry](docs/compatibility/java-api-surface.json).

This is an independently maintained JavaScript implementation. It is not affiliated with, sponsored by, or endorsed by the Java OWLAPI project; Java names identify compatibility authorities, not organizational continuity or complete parity.

Use the import path shown for each binding. The public API covers the package's declared entry points.

First public release targets record the planned debut of each binding. The version above identifies the package covered by this reference.

## `OWLManager`

A JavaScript implementation of the corresponding Java OWLAPI concept, scoped to the documented initial surface.

- Import: `owlapi/apibinding`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.apibinding.OWLManager
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: OWLManager.createOWLOntologyManager(options?)
- Supported members: static createOWLOntologyManager
- Omitted Java members: Java service-loader and injector overloads; Ontology-data factory creation overloads
- Public errors: OWLOntologyCreationError; UnparsableOntologyException
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.
- Evidence: apibinding/owlManager.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `ANNOTATION_VALUE_KINDS`

An immutable vocabulary used to classify supported OWL structural values.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: import { ANNOTATION_VALUE_KINDS } from "owlapi/model"
- Supported members: IRI; OWLAnonymousIndividual; OWLLiteral
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `AXIOM_KINDS`

An immutable vocabulary used to classify supported OWL structural values.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: import { AXIOM_KINDS } from "owlapi/model"
- Supported members: OWLDeclarationAxiom; OWLSubClassOfAxiom; OWLEquivalentClassesAxiom; OWLDisjointClassesAxiom; OWLDisjointUnionAxiom; OWLSubObjectPropertyOfAxiom; OWLSubPropertyChainOfAxiom; OWLEquivalentObjectPropertiesAxiom; OWLDisjointObjectPropertiesAxiom; OWLObjectPropertyDomainAxiom; OWLObjectPropertyRangeAxiom; OWLInverseObjectPropertiesAxiom; OWLFunctionalObjectPropertyAxiom; OWLInverseFunctionalObjectPropertyAxiom; OWLReflexiveObjectPropertyAxiom; OWLIrreflexiveObjectPropertyAxiom; OWLSymmetricObjectPropertyAxiom; OWLAsymmetricObjectPropertyAxiom; OWLTransitiveObjectPropertyAxiom; OWLSubDataPropertyOfAxiom; OWLEquivalentDataPropertiesAxiom; OWLDisjointDataPropertiesAxiom; OWLDataPropertyDomainAxiom; OWLDataPropertyRangeAxiom; OWLFunctionalDataPropertyAxiom; OWLDatatypeDefinitionAxiom; OWLHasKeyAxiom; OWLSameIndividualAxiom; OWLDifferentIndividualsAxiom; OWLClassAssertionAxiom; OWLObjectPropertyAssertionAxiom; OWLNegativeObjectPropertyAssertionAxiom; OWLDataPropertyAssertionAxiom; OWLNegativeDataPropertyAssertionAxiom; OWLAnnotationAssertionAxiom; OWLSubAnnotationPropertyOfAxiom; OWLAnnotationPropertyDomainAxiom; OWLAnnotationPropertyRangeAxiom
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `AXIOM_KINDS_WITH_SWRL`

Frozen axiom kind list for exhaustive dispatch including SWRLRule.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0`
- Call shape: import { AXIOM_KINDS_WITH_SWRL } from "owlapi/model"
- Supported members: OWLDeclarationAxiom; OWLSubClassOfAxiom; OWLEquivalentClassesAxiom; OWLDisjointClassesAxiom; OWLDisjointUnionAxiom; OWLSubObjectPropertyOfAxiom; OWLSubPropertyChainOfAxiom; OWLEquivalentObjectPropertiesAxiom; OWLDisjointObjectPropertiesAxiom; OWLObjectPropertyDomainAxiom; OWLObjectPropertyRangeAxiom; OWLInverseObjectPropertiesAxiom; OWLFunctionalObjectPropertyAxiom; OWLInverseFunctionalObjectPropertyAxiom; OWLReflexiveObjectPropertyAxiom; OWLIrreflexiveObjectPropertyAxiom; OWLSymmetricObjectPropertyAxiom; OWLAsymmetricObjectPropertyAxiom; OWLTransitiveObjectPropertyAxiom; OWLSubDataPropertyOfAxiom; OWLEquivalentDataPropertiesAxiom; OWLDisjointDataPropertiesAxiom; OWLDataPropertyDomainAxiom; OWLDataPropertyRangeAxiom; OWLFunctionalDataPropertyAxiom; OWLDatatypeDefinitionAxiom; OWLHasKeyAxiom; OWLSameIndividualAxiom; OWLDifferentIndividualsAxiom; OWLClassAssertionAxiom; OWLObjectPropertyAssertionAxiom; OWLNegativeObjectPropertyAssertionAxiom; OWLDataPropertyAssertionAxiom; OWLNegativeDataPropertyAssertionAxiom; OWLAnnotationAssertionAxiom; OWLSubAnnotationPropertyOfAxiom; OWLAnnotationPropertyDomainAxiom; OWLAnnotationPropertyRangeAxiom; SWRLRule
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: Pass this optional domain as the third dispatch argument to require handlers for all represented kinds, including SWRL.
- Evidence: model/scopedSwrl.test.js, model/dispatch.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `AddAxiom`

An immutable nominal change record consumed by the manager's selected behavior profile.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.AddAxiom
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new AddAxiom(ontology, axiom)
- Supported members: prototype.getAxiom; prototype.getOntology
- Omitted Java members: Change-data serialization, visitors and inverse-change protocols
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Records retain canonical ontology identity and validated immutable structural values. normative-v1 validates and commits a complete batch atomically with a boolean result; java-owlapi-5.5.1 applies changes sequentially and returns ChangeApplied. Mixed behavior profiles reject before application. Import changes reconcile only loaded state and never acquire documents.
- Evidence: model/rc2Changes.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `AddImport`

An immutable nominal change record consumed by the manager's selected behavior profile.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.AddImport
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new AddImport(ontology, importsDeclaration)
- Supported members: prototype.getImportDeclaration; prototype.getOntology
- Omitted Java members: Change-data serialization, visitors and inverse-change protocols
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Records retain canonical ontology identity and validated immutable structural values. normative-v1 validates and commits a complete batch atomically with a boolean result; java-owlapi-5.5.1 applies changes sequentially and returns ChangeApplied. Mixed behavior profiles reject before application. Import changes reconcile only loaded state and never acquire documents.
- Evidence: model/rc2Changes.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `AddOntologyAnnotation`

A JavaScript implementation of the corresponding Java OWLAPI concept, scoped to the documented initial surface.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.AddOntologyAnnotation
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-rc.1`
- Call shape: new AddOntologyAnnotation(ontology, annotation)
- Supported members: prototype.getAnnotation; prototype.getOntology
- Omitted Java members: Change-data, reverse-change, and visitor APIs
- Public errors: TypeError
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised. AddOntologyAnnotation is a frozen immutable record; Java change-data, reverse-change, and visitor APIs remain deliberately unavailable.
- Evidence: model/ontologyChanges.test.js, model/owlOntologyManager.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `CLASS_EXPRESSION_KINDS`

An immutable vocabulary used to classify supported OWL structural values.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: import { CLASS_EXPRESSION_KINDS } from "owlapi/model"
- Supported members: OWLClass; OWLObjectIntersectionOf; OWLObjectUnionOf; OWLObjectComplementOf; OWLObjectOneOf; OWLObjectSomeValuesFrom; OWLObjectAllValuesFrom; OWLObjectHasValue; OWLObjectHasSelf; OWLObjectMinCardinality; OWLObjectMaxCardinality; OWLObjectExactCardinality; OWLDataSomeValuesFrom; OWLDataAllValuesFrom; OWLDataHasValue; OWLDataMinCardinality; OWLDataMaxCardinality; OWLDataExactCardinality
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `DATA_PROPERTY_EXPRESSION_KINDS`

An immutable vocabulary used to classify supported OWL structural values.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: import { DATA_PROPERTY_EXPRESSION_KINDS } from "owlapi/model"
- Supported members: OWLDataProperty
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `DATA_RANGE_KINDS`

An immutable vocabulary used to classify supported OWL structural values.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: import { DATA_RANGE_KINDS } from "owlapi/model"
- Supported members: OWLDatatype; OWLDataIntersectionOf; OWLDataUnionOf; OWLDataComplementOf; OWLDataOneOf; OWLDatatypeRestriction
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `ENTITY_KINDS`

An immutable vocabulary used to classify supported OWL structural values.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: import { ENTITY_KINDS } from "owlapi/model"
- Supported members: OWLClass; OWLDatatype; OWLObjectProperty; OWLDataProperty; OWLAnnotationProperty; OWLNamedIndividual
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `INDIVIDUAL_KINDS`

An immutable vocabulary used to classify supported OWL structural values.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: import { INDIVIDUAL_KINDS } from "owlapi/model"
- Supported members: OWLNamedIndividual; OWLAnonymousIndividual
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `IRI`

A JavaScript implementation of the corresponding Java OWLAPI concept, scoped to the documented initial surface.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.IRI
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new IRI(...arguments)
- Supported members: prototype.equals; prototype.equalsIgnoreAnnotations; prototype.structuralKey; prototype.structuralKeyWithoutAnnotations; prototype.toString; prototype.toStructuralTuple; static create
- Omitted Java members: Java URI/File overloads and scheme helpers; Java Comparable ordering contract
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OBJECT_PROPERTY_EXPRESSION_KINDS`

An immutable vocabulary used to classify supported OWL structural values.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: import { OBJECT_PROPERTY_EXPRESSION_KINDS } from "owlapi/model"
- Supported members: OWLObjectProperty; OWLObjectInverseOf
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `OWLDataFactory`

A JavaScript implementation of the corresponding Java OWLAPI concept, scoped to the documented initial surface.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLDataFactory
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new OWLDataFactory(...arguments)
- Supported members: prototype.getBehaviorProfileId; prototype.getOWLAnnotation; prototype.getOWLAnnotationAssertionAxiom; prototype.getOWLAnnotationProperty; prototype.getOWLAnnotationPropertyDomainAxiom; prototype.getOWLAnnotationPropertyRangeAxiom; prototype.getOWLAnonymousIndividual; prototype.getOWLAsymmetricObjectPropertyAxiom; prototype.getOWLClass; prototype.getOWLClassAssertionAxiom; prototype.getOWLDataAllValuesFrom; prototype.getOWLDataComplementOf; prototype.getOWLDataExactCardinality; prototype.getOWLDataHasValue; prototype.getOWLDataIntersectionOf; prototype.getOWLDataMaxCardinality; prototype.getOWLDataMinCardinality; prototype.getOWLDataOneOf; prototype.getOWLDataProperty; prototype.getOWLDataPropertyAssertionAxiom; prototype.getOWLDataPropertyDomainAxiom; prototype.getOWLDataPropertyRangeAxiom; prototype.getOWLDataSomeValuesFrom; prototype.getOWLDataUnionOf; prototype.getOWLDatatype; prototype.getOWLDatatypeDefinitionAxiom; prototype.getOWLDatatypeRestriction; prototype.getOWLDeclarationAxiom; prototype.getOWLDifferentIndividualsAxiom; prototype.getOWLDisjointClassesAxiom; prototype.getOWLDisjointDataPropertiesAxiom; prototype.getOWLDisjointObjectPropertiesAxiom; prototype.getOWLDisjointUnionAxiom; prototype.getOWLEquivalentClassesAxiom; prototype.getOWLEquivalentDataPropertiesAxiom; prototype.getOWLEquivalentObjectPropertiesAxiom; prototype.getOWLFacetRestriction; prototype.getOWLFunctionalDataPropertyAxiom; prototype.getOWLFunctionalObjectPropertyAxiom; prototype.getOWLHasKeyAxiom; prototype.getOWLImportsDeclaration; prototype.getOWLInverseFunctionalObjectPropertyAxiom; prototype.getOWLInverseObjectPropertiesAxiom; prototype.getOWLIrreflexiveObjectPropertyAxiom; prototype.getOWLLiteral; prototype.getOWLNamedIndividual; prototype.getOWLNegativeDataPropertyAssertionAxiom; prototype.getOWLNegativeObjectPropertyAssertionAxiom; prototype.getOWLObjectAllValuesFrom; prototype.getOWLObjectComplementOf; prototype.getOWLObjectExactCardinality; prototype.getOWLObjectHasSelf; prototype.getOWLObjectHasValue; prototype.getOWLObjectIntersectionOf; prototype.getOWLObjectInverseOf; prototype.getOWLObjectMaxCardinality; prototype.getOWLObjectMinCardinality; prototype.getOWLObjectOneOf; prototype.getOWLObjectProperty; prototype.getOWLObjectPropertyAssertionAxiom; prototype.getOWLObjectPropertyDomainAxiom; prototype.getOWLObjectPropertyRangeAxiom; prototype.getOWLObjectSomeValuesFrom; prototype.getOWLObjectUnionOf; prototype.getOWLOntologyID; prototype.getOWLReflexiveObjectPropertyAxiom; prototype.getOWLSameIndividualAxiom; prototype.getOWLSubAnnotationPropertyOfAxiom; prototype.getOWLSubClassOfAxiom; prototype.getOWLSubDataPropertyOfAxiom; prototype.getOWLSubObjectPropertyOfAxiom; prototype.getOWLSubPropertyChainOfAxiom; prototype.getOWLSymmetricObjectPropertyAxiom; prototype.getOWLTransitiveObjectPropertyAxiom; prototype.getRDFSLabel
- Omitted Java members: SWRL object construction
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised. Construct with { behaviorProfileId } or obtain the manager's factory. The immutable identity follows factory-created values and manager ownership. Java-profile literal construction reproduces native boolean, integer, floating-point, language and PlainLiteral normalization; normative-v1 retains its separately accepted lexical contract.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLDocumentFormat`

A JavaScript implementation of the corresponding Java OWLAPI concept, scoped to the documented initial surface.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLDocumentFormat
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new OWLDocumentFormat(...arguments)
- Supported members: prototype.getOntologyLoaderMetaData; prototype.getParameter; prototype.withOntologyLoaderMetaData; prototype.withParameter
- Omitted Java members: setOntologyLoaderMetaData (use immutable withOntologyLoaderMetaData); Java parameter-map and prefix-format mutation APIs; Java document-format factory identity
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised. getOntologyLoaderMetaData returns RDFParserMetaData or undefined. withOntologyLoaderMetaData returns an immutable format copy instead of Java's mutating setter; withParameter retains historical parse metadata. Shared OWLDocumentFormats constants are never modified.
- Evidence: model/owlDocumentFormat.test.js, io/rdfParserMetaData.test.js

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLObjectKind`

An immutable vocabulary used to classify supported OWL structural values.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: import { OWLObjectKind } from "owlapi/model"
- Supported members: ANNOTATION; ANNOTATION_ASSERTION_AXIOM; ANNOTATION_PROPERTY; ANNOTATION_PROPERTY_DOMAIN_AXIOM; ANNOTATION_PROPERTY_RANGE_AXIOM; ANONYMOUS_INDIVIDUAL; ASYMMETRIC_OBJECT_PROPERTY_AXIOM; CLASS; CLASS_ASSERTION_AXIOM; DATATYPE; DATATYPE_DEFINITION_AXIOM; DATATYPE_RESTRICTION; DATA_ALL_VALUES_FROM; DATA_COMPLEMENT_OF; DATA_EXACT_CARDINALITY; DATA_HAS_VALUE; DATA_INTERSECTION_OF; DATA_MAX_CARDINALITY; DATA_MIN_CARDINALITY; DATA_ONE_OF; DATA_PROPERTY; DATA_PROPERTY_ASSERTION_AXIOM; DATA_PROPERTY_DOMAIN_AXIOM; DATA_PROPERTY_RANGE_AXIOM; DATA_SOME_VALUES_FROM; DATA_UNION_OF; DECLARATION_AXIOM; DIFFERENT_INDIVIDUALS_AXIOM; DISJOINT_CLASSES_AXIOM; DISJOINT_DATA_PROPERTIES_AXIOM; DISJOINT_OBJECT_PROPERTIES_AXIOM; DISJOINT_UNION_AXIOM; EQUIVALENT_CLASSES_AXIOM; EQUIVALENT_DATA_PROPERTIES_AXIOM; EQUIVALENT_OBJECT_PROPERTIES_AXIOM; FACET_RESTRICTION; FUNCTIONAL_DATA_PROPERTY_AXIOM; FUNCTIONAL_OBJECT_PROPERTY_AXIOM; HAS_KEY_AXIOM; IMPORTS_DECLARATION; INVERSE_FUNCTIONAL_OBJECT_PROPERTY_AXIOM; INVERSE_OBJECT_PROPERTIES_AXIOM; IRI; IRREFLEXIVE_OBJECT_PROPERTY_AXIOM; LITERAL; NAMED_INDIVIDUAL; NEGATIVE_DATA_PROPERTY_ASSERTION_AXIOM; NEGATIVE_OBJECT_PROPERTY_ASSERTION_AXIOM; OBJECT_ALL_VALUES_FROM; OBJECT_COMPLEMENT_OF; OBJECT_EXACT_CARDINALITY; OBJECT_HAS_SELF; OBJECT_HAS_VALUE; OBJECT_INTERSECTION_OF; OBJECT_INVERSE_OF; OBJECT_MAX_CARDINALITY; OBJECT_MIN_CARDINALITY; OBJECT_ONE_OF; OBJECT_PROPERTY; OBJECT_PROPERTY_ASSERTION_AXIOM; OBJECT_PROPERTY_DOMAIN_AXIOM; OBJECT_PROPERTY_RANGE_AXIOM; OBJECT_SOME_VALUES_FROM; OBJECT_UNION_OF; ONTOLOGY_ID; REFLEXIVE_OBJECT_PROPERTY_AXIOM; SAME_INDIVIDUAL_AXIOM; SUBCLASS_OF_AXIOM; SUB_ANNOTATION_PROPERTY_AXIOM; SUB_DATA_PROPERTY_AXIOM; SUB_OBJECT_PROPERTY_AXIOM; SUB_PROPERTY_CHAIN_AXIOM; SWRL_CLASS_ATOM; SWRL_DIFFERENT_INDIVIDUALS_ATOM; SWRL_OBJECT_PROPERTY_ATOM; SWRL_RULE; SWRL_SAME_INDIVIDUAL_ATOM; SWRL_VARIABLE; SYMMETRIC_OBJECT_PROPERTY_AXIOM; TRANSITIVE_OBJECT_PROPERTY_AXIOM
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `OWLOntology`

A JavaScript implementation of the corresponding Java OWLAPI concept, scoped to the documented initial surface.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLOntology
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new OWLOntology(...arguments)
- Supported members: prototype.containsAxiom; prototype.containsAxiomIgnoreAnnotations; prototype.containsEntityInSignature; prototype.getAnnotationAssertionAxioms; prototype.getAnnotationPropertiesInSignature; prototype.getAnnotationPropertyDomainAxioms; prototype.getAnnotationPropertyRangeAxioms; prototype.getAnnotations; prototype.getAsymmetricObjectPropertyAxioms; prototype.getAxiomCount; prototype.getAxioms; prototype.getAxiomsByType; prototype.getAxiomsIgnoreAnnotations; prototype.getClassAssertionAxioms; prototype.getClassesInSignature; prototype.getDataPropertiesInSignature; prototype.getDataPropertyAssertionAxioms; prototype.getDataPropertyDomainAxioms; prototype.getDataPropertyRangeAxioms; prototype.getDataSubPropertyAxiomsForSubProperty; prototype.getDataSubPropertyAxiomsForSuperProperty; prototype.getDatatypesInSignature; prototype.getDeclarationAxioms; prototype.getDifferentIndividualAxioms; prototype.getDisjointClassesAxioms; prototype.getEntitiesInSignature; prototype.getEquivalentClassesAxioms; prototype.getFunctionalDataPropertyAxioms; prototype.getFunctionalObjectPropertyAxioms; prototype.getImportsDeclarations; prototype.getIndividualsInSignature; prototype.getInverseFunctionalObjectPropertyAxioms; prototype.getInverseObjectPropertyAxioms; prototype.getIrreflexiveObjectPropertyAxioms; prototype.getLogicalAxiomCount; prototype.getLogicalAxioms; prototype.getNegativeDataPropertyAssertionAxioms; prototype.getNegativeObjectPropertyAssertionAxioms; prototype.getObjectPropertiesInSignature; prototype.getObjectPropertyAssertionAxioms; prototype.getObjectPropertyDomainAxioms; prototype.getObjectPropertyRangeAxioms; prototype.getObjectSubPropertyAxiomsForSubProperty; prototype.getObjectSubPropertyAxiomsForSuperProperty; prototype.getOntologyID; prototype.getPunnedIRIs; prototype.getReferencedAnonymousIndividuals; prototype.getReferencingAxioms; prototype.getReflexiveObjectPropertyAxioms; prototype.getSameIndividualAxioms; prototype.getSignature; prototype.getSubAnnotationPropertyOfAxioms; prototype.getSubClassAxiomsForSubClass; prototype.getSubClassAxiomsForSuperClass; prototype.getSymmetricObjectPropertyAxioms; prototype.getTransitiveObjectPropertyAxioms
- Omitted Java members: Java stream-returning query overloads; Java visitor overloads
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLOntologyLoaderConfiguration`

A JavaScript implementation of the corresponding Java OWLAPI concept, scoped to the documented initial surface.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLOntologyLoaderConfiguration
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new OWLOntologyLoaderConfiguration(...arguments)
- Supported members: prototype.getAuthorizationValue; prototype.getBehaviorProfileId; prototype.getConnectionTimeout; prototype.getEntityExpansionLimit; prototype.getRetriesToAttempt; prototype.isAcceptingHTTPCompression; prototype.isFollowRedirects; prototype.isLoadAnnotationAxioms; prototype.isStrict; prototype.setAcceptingHTTPCompression; prototype.setAuthorizationValue; prototype.setConnectionTimeout; prototype.setEntityExpansionLimit; prototype.setFollowRedirects; prototype.setLoadAnnotationAxioms; prototype.setRetriesToAttempt; prototype.setStrict; prototype.with; prototype.withFormat; prototype.withMissingImportHandling; prototype.withParsingMode; prototype.withRdfDatasetGraphPolicy; prototype.withRemoteImports; prototype.withRemoteJsonLdContexts; static defaults
- Omitted Java members: Java parser-factory and priority-collection settings; Java fluent setter for every Java-only loading option
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised. new OWLOntologyLoaderConfiguration({ behaviorProfileId }) selects an immutable identity, defaulting to normative-v1. with() and native fluent setters preserve that identity; a manager rejects a configuration from another profile. Native methods get/setConnectionTimeout, get/setRetriesToAttempt, is/setFollowRedirects, get/setEntityExpansionLimit, is/setStrict, is/setLoadAnnotationAxioms, get/setAuthorizationValue and is/setAcceptingHTTPCompression retain Java names, types, values and observed immutable-copy/no-op semantics. The Java profile adds no JS-only finite acquisition, token, expression, byte or work defaults. The qualified Java XML/provider limits remain explicit. Normative budgets and remote-default-deny behavior remain separately documented. An authorization grant is independent of either profile. NodeDocumentLoader consumes native transport values at actual resource acquisition; JSON-LD context transport follows its independent native provider. Caller-defined loaders own their transport implementation and are not qualified merely because configuration is passed to load().
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLOntologyManager`

A JavaScript implementation of the corresponding Java OWLAPI concept, scoped to the documented initial surface.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLOntologyManager
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new OWLOntologyManager(...arguments)
- Supported members: prototype.addAxiom; prototype.addAxioms; prototype.applyChange; prototype.applyChanges; prototype.createOntology; prototype.getBehaviorProfileId; prototype.getImportsClosure; prototype.getOWLDataFactory; prototype.getOntology; prototype.getOntologyFormat; prototype.getOntologyLoaderConfiguration; prototype.getOntologyWriterConfiguration; prototype.importsClosure; prototype.loadOntologyFromOntologyDocument; prototype.loadOntologyGraphFromOntologyDocument; prototype.removeAxiom; prototype.removeAxioms; prototype.saveOntology; prototype.setOntologyLoaderConfiguration; prototype.setOntologyWriterConfiguration
- Omitted Java members: Change and progress listeners; Storer and ontology-factory registration; IRI, stream, implicit-format, and default-document saveOntology overloads
- Public errors: DocumentLoadError; MissingImportError; OWLOntologyCreationError; OWLOntologyStateError; OWLOntologyStorageError; OWLStorerNotFoundError; UnparsableOntologyException
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised. getOntologyFormat returns this manager's loaded OWLDocumentFormat or undefined for a programmatically created ontology, and rejects foreign or removed ontologies. RDF metadata belongs to the original completed parse and remains historical after edits. importsClosure returns a frozen deterministic root-first array snapshot instead of Java's Stream<OWLOntology>; getImportsClosure returns a fresh defensive Set with the same order and membership. Both closure methods reject unknown ontology identities at the observed manager-query boundary. normative-v1 mutation operations validate and commit a complete batch atomically and return boolean. java-owlapi-5.5.1 applies sequential changes, retains native partial effects after failure, permits same-profile foreign targets where Java does, and returns ChangeApplied. Behavior-profile mismatches reject before publication. applyChange/applyChanges accept the exported axiom, import, ontology annotation and ontology ID records. Collection/varargs/stream overloads retain one JavaScript iterable adaptation. Native net-zero sequences can still return ChangeApplied.SUCCESSFULLY. LIFECYCLE-ASYNC-SAVE-OVERLOAD: saveOntology(ontology, format, target) returns Promise<void>, validates ownership and genuine format/target identities, and selects only the exact format key. normative-v1 saves one committed snapshot and atomically replaces target text after success. Java saves append to a reused StringDocumentTarget and retain native partial output at observed failure points. Unexpected renderer failures retain a cause and typed storage errors retain identity. getOntologyWriterConfiguration/setOntologyWriterConfiguration attach genuine immutable values to this manager; saveOntology captures native private settings before its first await, independently of later manager changes.
- Evidence: internal/loading/managedOntologyIndex.test.js, internal/model/axiomSemantics.test.js, internal/model/ontologyState.test.js, model/model.test.js, model/ontologyChanges.test.js, model/owlOntologyManager.integration.test.js, model/owlOntologyManager.test.js, test/package-boundary.test.mjs, internal/storage/storerRegistry.test.js, model/owlOntologyManager.storage.test.js

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLOntologyWriterConfiguration`

Immutable native writer settings with profile-specific copy behavior and format-specific consumers.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLOntologyWriterConfiguration
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new OWLOntologyWriterConfiguration()
- Supported members: prototype.getBehaviorProfileId; prototype.getIndentSize; prototype.isIndenting; prototype.isLabelsAsBanner; prototype.shouldSaveIdsForAllAnonymousIndividuals; prototype.shouldUseBanners; prototype.withBannersEnabled; prototype.withIndentSize; prototype.withIndenting; prototype.withLabelsAsBanner; prototype.withSaveIdsForAllAnonymousIndividuals
- Omitted Java members: shouldRemapAllAnonymousIndividualsIds / withRemapAllAnonymousIndividualsIds; isUseNamespaceEntities / withUseNamespaceEntities; shouldOutputNamedGraphIRI / withNamedGraphIRIEnabled
- Public errors: none specific
- Qualification: Defaults: isIndenting true, getIndentSize 4, shouldUseBanners true, isLabelsAsBanner false, shouldSaveIdsForAllAnonymousIndividuals false. normative-v1 copies preserve unrelated fields. Java no-op setters retain identity; changed copies reset indent size and banners while preserving labels-as-banner before applying the requested value. withIndentSize accepts Java int values in java-owlapi-5.5.1, including negative values, and nonnegative Java int values in normative-v1. The setting is consumed by the selected format at save time. Java RDF/XML consumes indentation, banners, labels and anonymous ID settings; OWL/XML consumes indentation, Turtle consumes banners and anonymous ID settings, and Functional Syntax ignores the presentation controls. Each selected behavior is tested at the real save boundary. Labels use lexical ordering of language, label text, then datatype, with IRI fallback. XML comment sanitization affects presentation only; labels remain unchanged RDF literals. No-language labels sort first. normative-v1 retains the documented 32 MiB UTF-8 output and depth budgets. java-owlapi-5.5.1 adds no finite output or structure-depth defaults. Resource exhaustion is a distinct error rather than malformed ontology output. Attach to the actual output manager using setOntologyWriterConfiguration, which returns undefined. Each save captures private immutable state before suspension; no live getter or global preferences are read.
- Evidence: model/owlOntologyWriterConfiguration.test.js, internal/storage/rdfxml/rdfXmlGraphWriter.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLStructuralObject`

A JavaScript implementation of the corresponding Java OWLAPI concept, scoped to the documented initial surface.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new OWLStructuralObject(...arguments)
- Supported members: prototype.equals; prototype.equalsIgnoreAnnotations; prototype.getAnnotatedAxiom; prototype.getAxiomWithoutAnnotations; prototype.structuralKey; prototype.structuralKeyWithoutAnnotations; prototype.toStructuralTuple
- Omitted Java members: Java concrete OWLObject subtype hierarchy; Java visitor and Comparable contracts
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWL_OBJECT_KINDS`

An immutable vocabulary used to classify supported OWL structural values.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: import { OWL_OBJECT_KINDS } from "owlapi/model"
- Supported members: IRI; OWLLiteral; OWLAnonymousIndividual; OWLAnnotation; OWLImportsDeclaration; OWLOntologyID; OWLClass; OWLDatatype; OWLObjectProperty; OWLDataProperty; OWLAnnotationProperty; OWLNamedIndividual; OWLObjectInverseOf; OWLObjectIntersectionOf; OWLObjectUnionOf; OWLObjectComplementOf; OWLObjectOneOf; OWLObjectSomeValuesFrom; OWLObjectAllValuesFrom; OWLObjectHasValue; OWLObjectHasSelf; OWLObjectMinCardinality; OWLObjectMaxCardinality; OWLObjectExactCardinality; OWLDataSomeValuesFrom; OWLDataAllValuesFrom; OWLDataHasValue; OWLDataMinCardinality; OWLDataMaxCardinality; OWLDataExactCardinality; OWLDataIntersectionOf; OWLDataUnionOf; OWLDataComplementOf; OWLDataOneOf; OWLDatatypeRestriction; OWLFacetRestriction; OWLDeclarationAxiom; OWLSubClassOfAxiom; OWLEquivalentClassesAxiom; OWLDisjointClassesAxiom; OWLDisjointUnionAxiom; OWLSubObjectPropertyOfAxiom; OWLSubPropertyChainOfAxiom; OWLEquivalentObjectPropertiesAxiom; OWLDisjointObjectPropertiesAxiom; OWLObjectPropertyDomainAxiom; OWLObjectPropertyRangeAxiom; OWLInverseObjectPropertiesAxiom; OWLFunctionalObjectPropertyAxiom; OWLInverseFunctionalObjectPropertyAxiom; OWLReflexiveObjectPropertyAxiom; OWLIrreflexiveObjectPropertyAxiom; OWLSymmetricObjectPropertyAxiom; OWLAsymmetricObjectPropertyAxiom; OWLTransitiveObjectPropertyAxiom; OWLSubDataPropertyOfAxiom; OWLEquivalentDataPropertiesAxiom; OWLDisjointDataPropertiesAxiom; OWLDataPropertyDomainAxiom; OWLDataPropertyRangeAxiom; OWLFunctionalDataPropertyAxiom; OWLDatatypeDefinitionAxiom; OWLHasKeyAxiom; OWLSameIndividualAxiom; OWLDifferentIndividualsAxiom; OWLClassAssertionAxiom; OWLObjectPropertyAssertionAxiom; OWLNegativeObjectPropertyAssertionAxiom; OWLDataPropertyAssertionAxiom; OWLNegativeDataPropertyAssertionAxiom; OWLAnnotationAssertionAxiom; OWLSubAnnotationPropertyOfAxiom; OWLAnnotationPropertyDomainAxiom; OWLAnnotationPropertyRangeAxiom
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `OWL_OBJECT_KINDS_WITH_SWRL`

Frozen OWL object kind list for exhaustive dispatch including represented SWRL rules, atoms and variables.

- Import: `owlapi/model`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0`
- Call shape: import { OWL_OBJECT_KINDS_WITH_SWRL } from "owlapi/model"
- Supported members: IRI; OWLLiteral; OWLAnonymousIndividual; OWLAnnotation; OWLImportsDeclaration; OWLOntologyID; OWLClass; OWLDatatype; OWLObjectProperty; OWLDataProperty; OWLAnnotationProperty; OWLNamedIndividual; OWLObjectInverseOf; OWLObjectIntersectionOf; OWLObjectUnionOf; OWLObjectComplementOf; OWLObjectOneOf; OWLObjectSomeValuesFrom; OWLObjectAllValuesFrom; OWLObjectHasValue; OWLObjectHasSelf; OWLObjectMinCardinality; OWLObjectMaxCardinality; OWLObjectExactCardinality; OWLDataSomeValuesFrom; OWLDataAllValuesFrom; OWLDataHasValue; OWLDataMinCardinality; OWLDataMaxCardinality; OWLDataExactCardinality; OWLDataIntersectionOf; OWLDataUnionOf; OWLDataComplementOf; OWLDataOneOf; OWLDatatypeRestriction; OWLFacetRestriction; OWLDeclarationAxiom; OWLSubClassOfAxiom; OWLEquivalentClassesAxiom; OWLDisjointClassesAxiom; OWLDisjointUnionAxiom; OWLSubObjectPropertyOfAxiom; OWLSubPropertyChainOfAxiom; OWLEquivalentObjectPropertiesAxiom; OWLDisjointObjectPropertiesAxiom; OWLObjectPropertyDomainAxiom; OWLObjectPropertyRangeAxiom; OWLInverseObjectPropertiesAxiom; OWLFunctionalObjectPropertyAxiom; OWLInverseFunctionalObjectPropertyAxiom; OWLReflexiveObjectPropertyAxiom; OWLIrreflexiveObjectPropertyAxiom; OWLSymmetricObjectPropertyAxiom; OWLAsymmetricObjectPropertyAxiom; OWLTransitiveObjectPropertyAxiom; OWLSubDataPropertyOfAxiom; OWLEquivalentDataPropertiesAxiom; OWLDisjointDataPropertiesAxiom; OWLDataPropertyDomainAxiom; OWLDataPropertyRangeAxiom; OWLFunctionalDataPropertyAxiom; OWLDatatypeDefinitionAxiom; OWLHasKeyAxiom; OWLSameIndividualAxiom; OWLDifferentIndividualsAxiom; OWLClassAssertionAxiom; OWLObjectPropertyAssertionAxiom; OWLNegativeObjectPropertyAssertionAxiom; OWLDataPropertyAssertionAxiom; OWLNegativeDataPropertyAssertionAxiom; OWLAnnotationAssertionAxiom; OWLSubAnnotationPropertyOfAxiom; OWLAnnotationPropertyDomainAxiom; OWLAnnotationPropertyRangeAxiom; SWRLRule; SWRLClassAtom; SWRLObjectPropertyAtom; SWRLVariable; SWRLSameIndividualAtom; SWRLDifferentIndividualsAtom
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: Pass this optional domain as the third dispatch argument to require handlers for all represented kinds, including SWRL.
- Evidence: model/scopedSwrl.test.js, model/dispatch.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `RemoveAxiom`

An immutable nominal change record consumed by the manager's selected behavior profile.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.RemoveAxiom
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new RemoveAxiom(ontology, axiom)
- Supported members: prototype.getAxiom; prototype.getOntology
- Omitted Java members: Change-data serialization, visitors and inverse-change protocols
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Records retain canonical ontology identity and validated immutable structural values. normative-v1 validates and commits a complete batch atomically with a boolean result; java-owlapi-5.5.1 applies changes sequentially and returns ChangeApplied. Mixed behavior profiles reject before application. Import changes reconcile only loaded state and never acquire documents.
- Evidence: model/rc2Changes.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `RemoveImport`

An immutable nominal change record consumed by the manager's selected behavior profile.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.RemoveImport
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new RemoveImport(ontology, importsDeclaration)
- Supported members: prototype.getImportDeclaration; prototype.getOntology
- Omitted Java members: Change-data serialization, visitors and inverse-change protocols
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Records retain canonical ontology identity and validated immutable structural values. normative-v1 validates and commits a complete batch atomically with a boolean result; java-owlapi-5.5.1 applies changes sequentially and returns ChangeApplied. Mixed behavior profiles reject before application. Import changes reconcile only loaded state and never acquire documents.
- Evidence: model/rc2Changes.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `RemoveOntologyAnnotation`

An immutable nominal change record consumed by the manager's selected behavior profile.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.RemoveOntologyAnnotation
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new RemoveOntologyAnnotation(ontology, annotation)
- Supported members: prototype.getAnnotation; prototype.getOntology
- Omitted Java members: Change-data serialization, visitors and inverse-change protocols
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Records retain canonical ontology identity and validated immutable structural values. normative-v1 validates and commits a complete batch atomically with a boolean result; java-owlapi-5.5.1 applies changes sequentially and returns ChangeApplied. Mixed behavior profiles reject before application. Import changes reconcile only loaded state and never acquire documents.
- Evidence: model/rc2Changes.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `SetOntologyID`

A JavaScript implementation of the corresponding Java OWLAPI concept, scoped to the documented initial surface.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.SetOntologyID
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-rc.1`
- Call shape: new SetOntologyID(ontology, ontologyID)
- Supported members: prototype.getNewOntologyID; prototype.getOntology; prototype.getOriginalOntologyID
- Omitted Java members: Java IRI constructor overload; Change-data, reverse-change, and visitor APIs
- Public errors: TypeError
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised. SetOntologyID is a frozen immutable record and accepts only OWLOntologyID; Java's IRI constructor overload and change-operation helpers remain deliberately unavailable.
- Evidence: internal/loading/managedOntologyIndex.test.js, model/ontologyChanges.test.js, model/owlOntologyManager.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `StructuralSet`

A JavaScript adaptation supporting the initial public OWLAPI workflow.

- Import: `owlapi/model`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLObject
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new StructuralSet(...arguments)
- Supported members: prototype.add; prototype.has; prototype.size; prototype.toSet; prototype.values
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `dispatchAnnotationValue`

Exhaustive kind-checked dispatch for one Java OWLAPI structural model family.

- Import: `owlapi/model`
- Kind: FUNCTION
- Java authority: org.semanticweb.owlapi.model.OWLObjectVisitorEx
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: dispatchAnnotationValue(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `dispatchAxiom`

Exhaustive kind-checked dispatch for one Java OWLAPI structural model family.

- Import: `owlapi/model`
- Kind: FUNCTION
- Java authority: org.semanticweb.owlapi.model.OWLObjectVisitorEx
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: dispatchAxiom(value, handlers); dispatchAxiom(value, handlers, AXIOM_KINDS_WITH_SWRL)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: The default domain is AXIOM_KINDS. Pass the exported AXIOM_KINDS_WITH_SWRL constant to visit represented SWRL values. Each kind in the selected domain requires a callable handler. An unknown domain or kind, or a missing handler, raises TypeError.
- Evidence: model/scopedSwrl.test.js, model/dispatch.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `dispatchClassExpression`

Exhaustive kind-checked dispatch for one Java OWLAPI structural model family.

- Import: `owlapi/model`
- Kind: FUNCTION
- Java authority: org.semanticweb.owlapi.model.OWLObjectVisitorEx
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: dispatchClassExpression(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `dispatchDataPropertyExpression`

Exhaustive kind-checked dispatch for one Java OWLAPI structural model family.

- Import: `owlapi/model`
- Kind: FUNCTION
- Java authority: org.semanticweb.owlapi.model.OWLObjectVisitorEx
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: dispatchDataPropertyExpression(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `dispatchDataRange`

Exhaustive kind-checked dispatch for one Java OWLAPI structural model family.

- Import: `owlapi/model`
- Kind: FUNCTION
- Java authority: org.semanticweb.owlapi.model.OWLObjectVisitorEx
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: dispatchDataRange(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `dispatchIndividual`

Exhaustive kind-checked dispatch for one Java OWLAPI structural model family.

- Import: `owlapi/model`
- Kind: FUNCTION
- Java authority: org.semanticweb.owlapi.model.OWLObjectVisitorEx
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: dispatchIndividual(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `dispatchObjectPropertyExpression`

Exhaustive kind-checked dispatch for one Java OWLAPI structural model family.

- Import: `owlapi/model`
- Kind: FUNCTION
- Java authority: org.semanticweb.owlapi.model.OWLObjectVisitorEx
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: dispatchObjectPropertyExpression(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `dispatchOwlObject`

Exhaustive kind-checked dispatch for one Java OWLAPI structural model family.

- Import: `owlapi/model`
- Kind: FUNCTION
- Java authority: org.semanticweb.owlapi.model.OWLObjectVisitorEx
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: dispatchOwlObject(value, handlers); dispatchOwlObject(value, handlers, OWL_OBJECT_KINDS_WITH_SWRL)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: The default domain is OWL_OBJECT_KINDS. Pass the exported OWL_OBJECT_KINDS_WITH_SWRL constant to visit represented SWRL values. Each kind in the selected domain requires a callable handler. An unknown domain or kind, or a missing handler, raises TypeError.
- Evidence: model/scopedSwrl.test.js, model/dispatch.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `AmbiguousRdfDatasetError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLOntologyCreationException
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new AmbiguousRdfDatasetError(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `DocumentLoadError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLOntologyCreationException
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new DocumentLoadError(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `GraphSelectionError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLOntologyCreationException
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new GraphSelectionError(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `MissingImportError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.UnloadableImportException
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new MissingImportError(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `OWLAPIError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLRuntimeException
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new OWLAPIError(...arguments)
- Supported members: constructor
- Omitted Java members: Java exception serialization and constructor overloads
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLOntologyCreationError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLOntologyCreationException
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new OWLOntologyCreationError(...arguments)
- Supported members: constructor
- Omitted Java members: Java exception constructor and serialization overloads
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLOntologyStateError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLRuntimeException
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new OWLOntologyStateError(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `OWLOntologyStorageError`

The canonical storage error, including lossless-representation failures identified by a safe reason field.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLOntologyStorageException
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.1`
- Call shape: new OWLOntologyStorageError(message?, details?)
- Supported members: constructor
- Omitted Java members: Java Throwable-only and serialization constructor forms
- Public errors: none specific
- Qualification: PARITY-ERROR-SUFFIX: Java OWLOntologyStorageException uses the established JavaScript Error suffix. PARITY-ERROR-HIERARCHY: extends the existing OWLAPIError root rather than introducing Java's checked OWLException hierarchy. PARITY-ERROR-NAMESPACE: the canonical binding is owned by owlapi/io and re-exported only through the existing bare aggregate, not owlapi/model. PARITY-STORAGE-REASON: code ONTOLOGY_STORAGE_FAILED and safe own reason ONTOLOGY_NOT_REPRESENTABLE classify lossless-storage failures without a new public subclass; native cause and protected identity follow OWLAPIError.
- Evidence: io/io.test.js, test/package-boundary.test.mjs, test/installed-package-boundary.mjs, test/installed-package-smoke.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLParserError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io.OWLParserException
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new OWLParserError(...arguments)
- Supported members: constructor
- Omitted Java members: Java exception constructor and line/column overloads
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLStorerNotFoundError`

A storage-error subtype for an OWLDocumentFormat with no matching storer.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLStorerNotFoundException
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.1`
- Call shape: new OWLStorerNotFoundError(format)
- Supported members: constructor
- Omitted Java members: Java exception serialization
- Public errors: none specific
- Qualification: PARITY-ERROR-SUFFIX: Java OWLStorerNotFoundException uses the established JavaScript Error suffix and stable STORER_NOT_FOUND code. PARITY-ERROR-HIERARCHY: extends OWLOntologyStorageError, retaining Java's storage-exception subtype relation; the constructor takes the requested OWLDocumentFormat and exposes no getFormat() member. PARITY-ERROR-NAMESPACE: the canonical binding is owned by owlapi/io and re-exported only through the existing bare aggregate, not owlapi/model.
- Evidence: io/io.test.js, test/package-boundary.test.mjs, test/installed-package-boundary.mjs, test/installed-package-smoke.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLSyntaxError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io.OWLParserException
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new OWLSyntaxError(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `ParserMismatchError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io.OWLParserException
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new ParserMismatchError(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `RDFOntologyHeaderStatus`

A JavaScript-specific helper at an approved Java OWLAPI namespace boundary.

- Import: `owlapi/io`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.io.RDFOntologyHeaderStatus
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.1`
- Call shape: import { RDFOntologyHeaderStatus } from "owlapi/io"
- Supported members: PARSED_MULTIPLE_HEADERS; PARSED_ONE_HEADER; PARSED_ZERO_HEADERS
- Omitted Java members: Java enum methods
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised. A frozen string-valued vocabulary with PARSED_ZERO_HEADERS, PARSED_ONE_HEADER and PARSED_MULTIPLE_HEADERS, replacing Java enum instances.
- Evidence: io/rdfParserMetaData.test.js, model/rdfConsumerCompatibility.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `RDFParserMetaData`

A JavaScript adaptation supporting the initial public OWLAPI workflow.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io.RDFParserMetaData
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.1`
- Call shape: new RDFParserMetaData(...arguments)
- Supported members: prototype.getGuessedDeclarations; prototype.getHeaderState; prototype.getTripleCount; prototype.getUnparsedTriples
- Omitted Java members: Java RDFTriple/RDFNode wrapper hierarchy, Java Stream and Class-valued Multimap APIs, serialization and positional constructor overload
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised. Construct with {tripleCount, headerState, unparsedTriples = [], guessedDeclarations = []}; all inputs are defensively copied into immutable parse metadata. getUnparsedTriples returns a frozen array of {subject, predicate, object} RDF/JS-shaped term records, not Java RDFTriple instances. Each record has termType and value; literals also have language and datatype {termType: NamedNode, value}, and optionally direction. Blank-node labels are local to the containing document metadata. getGuessedDeclarations returns a frozen array of {iri: IRI, entityType: OWLObjectKind} for entity roles in this document's reconstructed structure without explicit local/imported declarations or built-in status. This replaces Java's IRI-to-Class multimap and does not itself add Declaration axioms; unused imported roles are excluded. java-owlapi-5.5.1 getTripleCount counts source statement occurrences before deduplication and getHeaderState preserves the released consumer's constant PARSED_ONE_HEADER. normative-v1 counts selected unique triples and distinct explicit owl:Ontology subjects, including ZERO and MULTIPLE. Metadata remains available when collectWarnings is false. It records the original parse; it neither tracks subsequent ontology edits nor certifies complete source preservation, inferred-axiom provenance or current source assessment.
- Evidence: io/rdfParserMetaData.test.js, model/behaviorParserSelection.test.js, model/rdfConsumerCompatibility.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `ResourceLimitError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLRuntimeException
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new ResourceLimitError(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `SecurityPolicyError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.OWLOntologyLoaderConfiguration
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new SecurityPolicyError(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `StreamDocumentSource`

A format-independent UTF-8 ontology document source backed by a replayable byte stream.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io.StreamDocumentSource
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0`
- Call shape: new StreamDocumentSource(open, { contentType, documentIRI, fileName, format }?); new StreamDocumentSource(bytes, { contentType, documentIRI, fileName, format }?)
- Supported members: prototype.getContentType; prototype.getDocumentIRI; prototype.getFileName; prototype.getFormat; prototype.openBytes
- Omitted Java members: none recorded
- Public errors: TypeError
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation. The factory receives an AbortSignal and opens a fresh synchronous or asynchronous iterable of UTF-8 Uint8Array chunks, or a ReadableStream, for each sniff or parser attempt. Passing a Uint8Array takes a private snapshot that each parser attempt can read again. Metadata and format selection follow StringDocumentSource. The manager counts bytes before decoding and releases the reader on parser failure or cancellation.
- Evidence: io/streamDocument.test.js, io/node/nodeDocumentLoaderStream.test.js, internal/parsing/rdfxml/rdfXmlStream.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `StreamDocumentTarget`

A format-independent ontology document target with a caller-owned UTF-8 byte sink.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io.StreamDocumentTarget
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0`
- Call shape: new StreamDocumentTarget(sink)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: TypeError
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation. The sink receives one single-pass iterable of UTF-8 Uint8Array chunks in the selected storage format and must consume it to completion. The sink owns its output lifecycle and can stage its writes before publication.
- Evidence: io/streamDocument.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `StringDocumentSource`

A JavaScript adaptation supporting the initial public OWLAPI workflow.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io.StringDocumentSource
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new StringDocumentSource(...arguments)
- Supported members: prototype.getContentType; prototype.getDocumentIRI; prototype.getFileName; prototype.getFormat; prototype.getText
- Omitted Java members: Java Reader/InputStream accessors; Java constructor overloads using OWLDocumentFormat and MIME metadata
- Public errors: TypeError
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `StringDocumentTarget`

An in-memory ontology document target with Java's toString() text reader; the manager's behavior profile selects append or complete replacement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io.StringDocumentTarget
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.1`
- Call shape: new StringDocumentTarget()
- Supported members: prototype.toString
- Omitted Java members: getWriter() and the Java Writer protocol (PARITY-TARGET-WRITER-OMISSION)
- Public errors: none specific
- Qualification: PARITY-TARGET-WRITER-OMISSION: toString() is the only public text reader; no getText(), getWriter(), write(), append(), or constructor-text overload is exposed. PARITY-TARGET-ATOMIC-COMMIT is the historical normative-v1 contract: complete-text replacement retains prior text after failure. java-owlapi-5.5.1 appends and preserves native partial output at characterized failure boundaries. The target stores text without selecting its own behavior profile.
- Evidence: io/stringDocumentTarget.test.js, test/package-boundary.test.mjs, test/installed-package-boundary.mjs, test/installed-package-smoke.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `UnloadableImportError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.model.UnloadableImportException
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new UnloadableImportError(...arguments)
- Supported members: constructor
- Omitted Java members: Java import-declaration and creation-exception accessors
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `UnparsableOntologyException`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io.UnparsableOntologyException
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-alpha.0`
- Call shape: new UnparsableOntologyException(...arguments)
- Supported members: constructor
- Omitted Java members: Java parser-to-exception map and document-IRI constructor overloads
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `UnsupportedConstructError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io.OWLParserException
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new UnsupportedConstructError(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `XmlParseError`

A stable public error category used by ontology loading, parsing, or policy enforcement.

- Import: `owlapi/io`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io.OWLParserException
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: new XmlParseError(...arguments)
- Supported members: constructor
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: io/io.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `OWLDocumentFormats`

Immutable identities for every ontology document format supported by the initial parser set.

- Import: `owlapi/formats`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.formats
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-alpha.0`
- Call shape: import { OWLDocumentFormats } from "owlapi/formats"
- Supported members: DL; FUNCTIONAL; JSON_LD; KRSS1; KRSS2; MANCHESTER; N_QUADS; N_TRIPLES; OWL_XML; RDF_XML; TRIG; TURTLE
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation.
- Evidence: model/model.test.js, test/package-boundary.test.mjs

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `RDFXMLDocumentFormat`

Java-backed RDF/XML format with bounded inherited prefix operations and captured save-time preferences.

- Import: `owlapi/formats`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.formats.RDFXMLDocumentFormat
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new RDFXMLDocumentFormat()
- Supported members: prototype.asPrefixOWLDocumentFormat; prototype.clear; prototype.containsPrefixMapping; prototype.copyPrefixesFrom; prototype.getDefaultPrefix; prototype.getOntologyLoaderMetaData; prototype.getParameter; prototype.getPrefix; prototype.getPrefixName2PrefixMap; prototype.getPrefixNames; prototype.isPrefixOWLDocumentFormat; prototype.setDefaultPrefix; prototype.setPrefix; prototype.unregisterNamespace; prototype.withOntologyLoaderMetaData; prototype.withParameter
- Omitted Java members: Prefix comparator, prefix IRI conversion and Stream overloads; setPrefixManager and standalone PrefixManager/PrefixDocumentFormat exports
- Public errors: none specific
- Qualification: Prefix methods use Java names. getPrefixName2PrefixMap and getPrefixNames return defensive Map/Set copies. copyPrefixesFrom accepts a native RDFXMLDocumentFormat or Map and validates the complete copy before mutation. Missing prefixes return null. Instances have frozen public identity and mutable private prefixes. Shared OWLDocumentFormats constants remain immutable. Loaded RDF/XML prefixes are retained in immutable source metadata; getOntologyFormat returns a cached independently mutable format without altering historical parse evidence. Existing withParameter and withOntologyLoaderMetaData adaptations preserve concrete format type and copy prefixes. RDF/XML honors only the Java parameter force xsd:string on literals, accepting booleans with false default. Each save captures private prefix/parameter values before suspension. Default namespaces determine xml:base following Java's trailing-hash rule. Explicit unused mappings are retained; declarations sort by prefix length then lexical order. No Java runtime renderer class or custom formatting profile is exported.
- Evidence: formats/rdfXMLDocumentFormat.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `NodeDocumentLoader`

A JavaScript adaptation supporting the initial public OWLAPI workflow.

- Import: `owlapi/io/node`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.io
- Relationship: JS_EXTENSION; compatibility: NOT_APPLICABLE
- First public release target: `0.1.0-rc.3`
- Call shape: new NodeDocumentLoader(...arguments)
- Supported members: prototype.authorize; prototype.load
- Omitted Java members: none recorded
- Public errors: DocumentLoadError; ResourceLimitError; SecurityPolicyError; TypeError; RangeError
- Qualification: This helper is public because it makes the supported structural API practical in JavaScript; it is not claimed as a Java type translation. Construct with { authorize(resourceIRI, context) }. The callback must return true for each requested operation; receiving a loader never silently grants access to a new destination. load(IRI, { config, purpose, signal }) returns a Promise for a StringDocumentSource or a replayable StreamDocumentSource. The manager accepts a document IRI when configured with a loader. The configuration fixes each operation's behavior profile. Native ontology-document settings and the separate Java JSON-LD context provider settings are consumed by their actual transport boundaries. The Node-only adapter authorizes hostname resolution, the pinned IP address, redirects, credentials, resolved local file paths and file reads. It does not use ambient URL credentials or automatically enable network access in a manager. The read-file context requiresStablePathAncestors=true means its grant also guarantees trusted, stable parent directories throughout acquisition. Attacker-writable directory trees require a caller-owned loader with platform-specific file-handle authorization; portable Node pathname checks cannot provide that containment. Java ontology documents retain the requested parsing base; contexts use the final document URL. Gzip, raw DEFLATE, XZ and first-entry ZIP input follow the qualified Java provider. Native dependencies, permission decisions and caller cancellation remain host capabilities. Browser document parsing remains supported; browser external transport parity is not qualified. See docs/compatibility/profiles/java-owlapi-5.5.1/transport-decision.md and its live qualification status.
- Evidence: io/node/nodeDocumentLoader.test.js

Use this export only through its documented package specifier; do not infer additional Java API compatibility from its namespace.

## `AnnotationValueShortFormProvider`

Uses captured annotation and language preferences with explicitly supplied live ontology snapshots.

- Import: `owlapi/util`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.util.AnnotationValueShortFormProvider
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new AnnotationValueShortFormProvider(properties, preferredLanguageMap, ontologySetProvider, alternateProvider?); provider.getShortForm(entity)
- Supported members: prototype.dispose; prototype.getAnnotationProperties; prototype.getPreferredLanguageMap; prototype.getShortForm
- Omitted Java members: Custom IRIShortFormProvider constructor; setLiteralRenderer(StringAnnotationVisitor)
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. The ontology-set provider and short-form callbacks are synchronous. Property and language preferences are copied; getters return defensive copies. Label selection observes the approved native preference order and fallback.
- Evidence: util/shortFormProviders.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLEntityRemover`

Collects direct removal proposals for the six named entity kinds.

- Import: `owlapi/util`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.util.OWLEntityRemover
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new OWLEntityRemover(ontologyOrIterable); remover.visit(entity); remover.getChanges(); remover.reset()
- Supported members: prototype.getChanges; prototype.reset; prototype.visit
- Omitted Java members: Structural accept(visitor) protocol; Implicit application and recursive deletion
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Direct visit is the approved visitor adaptation. Selected ontology identities are captured; repeated visits append proposals and getChanges returns a fresh array. reset clears collected proposals.
- Evidence: util/rc2Transforms.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLEntityRenamer`

Proposes changes from captured ontologies and current committed snapshots without applying them.

- Import: `owlapi/util`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.util.OWLEntityRenamer
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new OWLEntityRenamer(manager, ontologyIterable); renamer.changeIRI(entityOrIRI, iri); renamer.changeIRI(entityIRIMap)
- Supported members: prototype.changeIRI
- Omitted Java members: Unselected visitor and Stream overloads
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Returns defensive eager arrays. Typed entities preserve punning distinctions; IRI-wide replacement includes all selected typed references and relevant annotation positions. Reconstruction preserves anonymous identity.
- Evidence: util/rc2Transforms.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLObjectDuplicator`

Canonical factory reconstruction with captured structural maps and instance-owned anonymous remapping.

- Import: `owlapi/util`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.util.OWLObjectDuplicator
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new OWLObjectDuplicator(manager); new OWLObjectDuplicator(entityIRIMap, manager); new OWLObjectDuplicator(entityIRIMap, literalMap, manager); new OWLObjectDuplicator(manager, iriMap); duplicator.duplicateObject(object)
- Supported members: prototype.duplicateObject
- Omitted Java members: Explicit RemappingIndividualProvider constructors; Public visitor methods; Ontology, ID, import-declaration and SWRL duplication
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Map entries are copied and structural values validated before capture. Typed entity replacement differs from IRI-wide replacement. Repeated anonymous inputs share one new identity within a duplicator; different instances have distinct anonymous scopes. Structural limits reject incomplete reconstruction.
- Evidence: util/rc2Transforms.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLOntologyImportsClosureSetProvider`

A provider that queries the current imports closure on each call and returns that call's defensive JavaScript Set snapshot.

- Import: `owlapi/util`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.util.OWLOntologyImportsClosureSetProvider
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.1`
- Call shape: new OWLOntologyImportsClosureSetProvider(manager, rootOntology)
- Supported members: prototype.ontologies
- Omitted Java members: none recorded
- Public errors: OWLOntologyStateError; TypeError
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised. ontologies returns a fresh defensive JavaScript Set instead of Java's Stream<OWLOntology>. Each ontologies() call reads the manager's current closure and returns that call's defensive snapshot. Construction does not query the manager; unknown-ontology failure occurs at query time.
- Evidence: util/owlOntologyImportsClosureSetProvider.test.js, test/package-boundary.test.mjs, test/installed-package-smoke.mjs, test/consumers/browser/browser-consumers.playwright.js

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLOntologyMerger`

A Java-shaped ontology merger that materializes the structural union of supplied direct axioms.

- Import: `owlapi/util`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.util.OWLOntologyMerger
- Relationship: JAVA_ANALOGUE; compatibility: ADAPTED
- First public release target: `0.1.0-rc.1`
- Call shape: new OWLOntologyMerger(provider); new OWLOntologyMerger(provider, mergeOnlyLogicalAxioms)
- Supported members: prototype.createMergedOntology
- Omitted Java members: OWLAxiomFilter constructor overload and passes(axiom) surface
- Public errors: OWLOntologyStateError; TypeError
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised. createMergedOntology copies direct axioms into a new destination-owned ontology without transferring source ownership. The destination profile governs explicit mixed-profile copies. normative-v1 validates the complete snapshot before target creation; Java creates the target before querying the provider and retains copied axioms after later provider failure. A Java target identity collision prevents the provider call. The optional boolean constructor form selects Java-compatible logical-axiom filtering; the OWLAxiomFilter constructor remains unavailable. An omitted ontologyIRI creates an anonymous target; a supplied value must be an IRI.
- Evidence: util/owlOntologyMerger.test.js, util/behaviorMerger.test.js, test/package-boundary.test.mjs, test/installed-package-smoke.mjs, test/consumers/browser/browser-consumers.playwright.js

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `SimpleShortFormProvider`

A synchronous Java-shaped entity short form provider.

- Import: `owlapi/util`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.util.SimpleShortFormProvider
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new SimpleShortFormProvider(); provider.getShortForm(entity); provider.dispose()
- Supported members: prototype.dispose; prototype.getShortForm
- Omitted Java members: Java serialization
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Uses the observed NCName suffix, with angle-bracketed full IRI fallback. dispose is a no-op.
- Evidence: util/shortFormProviders.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWL2DLProfile`

An asynchronous OWL 2 DL checker over the managed import closure, with profile-owned defaults and a separate source-qualified assessment.

- Import: `owlapi/profiles`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.profiles.OWL2DLProfile
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.1`
- Call shape: new OWL2DLProfile(); await profile.checkOntology(ontology, options?)
- Supported members: prototype.checkOntology; prototype.getIRI; prototype.getName
- Omitted Java members: Java visitor implementation classes; getDatatypeIRIs(); Stream and Collection overloads
- Public errors: none specific
- Qualification: Returns a Promise and supports cooperative cancellation and resource limits; incomplete validation is unverified, never valid. The formal verdict applies to the structural OWL closure. Optional sourceAssessment also validates retained RDF/RDFS structures and parsed expressions before consumer filtering. Only trusted original source arity and unambiguous typed use qualify the two documented normalization/declaration differences; mutation invalidates that evidence. normative-v1 uses the accepted OWL datatype/constraint contracts. java-owlapi-5.5.1 uses the released Java datatype patterns, facets, constraint scope and exclusions. An explicitly selected checker profile must match the ontology; omission binds the ontology's immutable identity.
- Evidence: profiles/owl2DLProfile.test.js, model/rdfsSourcePreservation.test.js, model/sourcePropertyRoles.test.js, internal/profiles/datatypes.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWL2ELProfile`

An asynchronous bounded OWL 2 EL structural checker over the managed import closure.

- Import: `owlapi/profiles`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.profiles.OWL2ELProfile
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new OWL2ELProfile(); await profile.checkOntology(ontology, options?)
- Supported members: prototype.checkOntology; prototype.getIRI; prototype.getName
- Omitted Java members: Java visitor classes; getDatatypeIRIs(); Stream and Collection overloads
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Reuses the formal report and separate source-assessment protocol. Complete structural validation, global constraints and profile-specific grammar share one work budget; incomplete validation is unverified. Native discrepancies require separately accepted bounded decisions.
- Evidence: profiles/rc2Profiles.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWL2QLProfile`

An asynchronous bounded OWL 2 QL structural checker over the managed import closure.

- Import: `owlapi/profiles`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.profiles.OWL2QLProfile
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new OWL2QLProfile(); await profile.checkOntology(ontology, options?)
- Supported members: prototype.checkOntology; prototype.getIRI; prototype.getName
- Omitted Java members: Java visitor classes; getDatatypeIRIs(); Stream and Collection overloads
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Reuses the formal report and separate source-assessment protocol. Complete structural validation, global constraints and profile-specific grammar share one work budget; incomplete validation is unverified. Native discrepancies require separately accepted bounded decisions.
- Evidence: profiles/rc2Profiles.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWL2RLProfile`

An asynchronous bounded OWL 2 RL structural checker over the managed import closure.

- Import: `owlapi/profiles`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.profiles.OWL2RLProfile
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new OWL2RLProfile(); await profile.checkOntology(ontology, options?)
- Supported members: prototype.checkOntology; prototype.getIRI; prototype.getName
- Omitted Java members: Java visitor classes; getDatatypeIRIs(); Stream and Collection overloads
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Reuses the formal report and separate source-assessment protocol. Complete structural validation, global constraints and profile-specific grammar share one work budget; incomplete validation is unverified. Native discrepancies require separately accepted bounded decisions.
- Evidence: profiles/rc2Profiles.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `OWLProfileReport`

An immutable checker result separating valid, invalid and unverified outcomes, with stable violation records and optional source assessment.

- Import: `owlapi/profiles`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.profiles.OWLProfileReport
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.1`
- Call shape: await new OWL2DLProfile().checkOntology(ontology, options?)
- Supported members: prototype.getOntology; prototype.getProfile; prototype.getSourceAssessment; prototype.getViolations; prototype.isInProfile
- Omitted Java members: Java violation class hierarchy; Java stream/visitor overloads; Java constructor overloads
- Public errors: none specific
- Qualification: isInProfile() returns true only for a completed valid formal check and throws ResourceLimitError for incomplete resource-limited validation. Exhaustion is not an invalid-ontology verdict. getSourceAssessment() returns the separately stated source-qualified verdict when requested. Violations are immutable data records rather than Java visitor objects. getOntology() and getProfile() retain their input identities. Additional status, closure revisions, unverifiedChecks and sourceAssessment fields expose bounded JavaScript validation evidence; direct construction does not execute validation.
- Evidence: profiles/owl2DLProfile.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `AxiomAnnotations`

Frozen explicit query policy values with Java-shaped names.

- Import: `owlapi/model/parameters`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.parameters.AxiomAnnotations
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: AxiomAnnotations.CONSIDER_AXIOM_ANNOTATIONS / AxiomAnnotations.IGNORE_AXIOM_ANNOTATIONS
- Supported members: CONSIDER_AXIOM_ANNOTATIONS; IGNORE_AXIOM_ANNOTATIONS
- Omitted Java members: Java enum instance methods
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Omitted imports scope retains direct-only behavior. Only selected scope-bearing overloads accept these values; named axiom index accessors stay direct-only.
- Evidence: model/rc2Queries.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `ChangeApplied`

A JavaScript-specific helper at an approved Java OWLAPI namespace boundary.

- Import: `owlapi/model/parameters`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.parameters.ChangeApplied
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.3`
- Call shape: import { ChangeApplied } from "owlapi/model/parameters"
- Supported members: NO_OPERATION; SUCCESSFULLY; UNSUCCESSFULLY
- Omitted Java members: none recorded
- Public errors: none specific
- Qualification: Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised. Frozen Java-compatible SUCCESSFULLY, NO_OPERATION and UNSUCCESSFULLY values. Java-profile manager changes return this vocabulary; normative-v1 retains the accepted boolean adaptation.
- Evidence: model/behaviorMutation.test.js

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `Imports`

Frozen explicit query policy values with Java-shaped names.

- Import: `owlapi/model/parameters`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.model.parameters.Imports
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: Imports.EXCLUDED / Imports.INCLUDED
- Supported members: EXCLUDED; INCLUDED
- Omitted Java members: Java enum instance methods
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Omitted imports scope retains direct-only behavior. Only selected scope-bearing overloads accept these values; named axiom index accessors stay direct-only.
- Evidence: model/rc2Queries.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `EntitySearcher`

Asserted entity and annotation searches over explicitly supplied ontologies.

- Import: `owlapi/search`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.search.EntitySearcher
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: EntitySearcher.getSuperClasses(entity, ontologyOrIterable); EntitySearcher.getAnnotations(subject, ontology, property?); Selected static methods documented in the baseline
- Supported members: static getAnnotationAssertionAxioms; static getAnnotationObjects; static getAnnotations; static getDisjointClasses; static getDomains; static getEquivalentClasses; static getInverses; static getRanges; static getSubClasses; static getSubProperties; static getSuperClasses; static getSuperProperties; static isAsymmetric; static isFunctional; static isInverseFunctional; static isIrreflexive; static isReflexive; static isSymmetric; static isTransitive
- Omitted Java members: All unselected search methods and Java Stream protocols
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Java Stream results are single-use lazy iterables in both behavior profiles. They read current ontology state on consumption and preserve multiplicity, including repeated ontology inputs and annotated variants. Boolean searches remain eager. Search never expands imports implicitly. Selected ontology iterable overloads retain their native property-filter requirements. getDisjointClasses retains the queried operand; getEquivalentClasses excludes it.
- Evidence: search/entitySearcher.test.js, search/nativeSearch.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `ManchesterOWLSyntaxOWLObjectRendererImpl`

Plain Manchester text for the selected complete structural-kind inventory.

- Import: `owlapi/manchestersyntax/renderer`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.manchestersyntax.renderer.ManchesterOWLSyntaxOWLObjectRendererImpl
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new ManchesterOWLSyntaxOWLObjectRendererImpl(); renderer.render(object); renderer.setShortFormProvider(provider)
- Supported members: prototype.getBehaviorProfileId; prototype.render; prototype.setShortFormProvider
- Omitted Java members: Short aliases; Ontology storage; HTML and DOM rendering
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Validates canonical input before invoking a captured synchronous provider. Preserves observed Java precedence, whitespace and annotation behavior; anonymous names are compared through one consistent bijection. The immutable behaviorProfileId selects resource defaults: normative-v1 uses explicit output/depth budgets and java-owlapi-5.5.1 adds no such finite defaults.
- Evidence: manchestersyntax/renderer/renderer.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `LocalityClass`

Frozen selected syntactic-locality modes.

- Import: `owlapi/modularity/locality`
- Kind: CONSTANT
- Java authority: org.semanticweb.owlapi.modularity.locality.LocalityClass
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: LocalityClass.BOTTOM / LocalityClass.TOP / LocalityClass.STAR
- Supported members: BOTTOM; STAR; TOP
- Omitted Java members: Java enum reflection helpers
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. BOTTOM and TOP retain the pinned public Java evaluator semantics. STAR alternates shrinking modules to a fixed point.
- Evidence: modularity/locality/locality.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.

## `SyntacticLocalityModuleExtractor`

Captured structural axiom base and asynchronous eager syntactic-locality modules.

- Import: `owlapi/modularity/locality`
- Kind: CLASS
- Java authority: org.semanticweb.owlapi.modularity.locality.SyntacticLocalityModuleExtractor
- Relationship: JS_ADAPTATION; compatibility: ADAPTED
- First public release target: `0.1.0-rc.2`
- Call shape: new SyntacticLocalityModuleExtractor(localityClass, axiomIterable); extractor.axiomBase(); extractor.containsAxiom(axiom); extractor.getLocalityClass(); await extractor.extract(seedIterable, filter?, options?)
- Supported members: prototype.axiomBase; prototype.containsAxiom; prototype.extract; prototype.getLocalityClass
- Omitted Java members: extractAsOntology; globals / tautologies / everyModuleContains / noModuleContains; Reasoner-backed and legacy extractors
- Public errors: none specific
- Qualification: Selected members and omissions are governed by docs/plans/0.1.0-rc.2-java-parity-baseline.md. Unlisted Java members are unavailable. Constructor captures immutable axioms; returned arrays are defensive. Filter executes synchronously before propagation. Absent original-base seeds reject with TypeError. STAR retains the original entity index. Owner decision of 2026-10-09 follows Java's lack of numerical caps. maxWork, maxAxioms, maxDepth, maxAnnotationDepth and timeoutMs default to null and accept optional caller limits; one shared work/deadline budget spans all extraction phases and STAR passes. signal cancellation and limit exhaustion reject without partial output.
- Evidence: modularity/locality/locality.test.js, test/package-boundary.test.mjs

Use the documented JavaScript call shapes and treat unlisted Java overloads or members as unavailable.
