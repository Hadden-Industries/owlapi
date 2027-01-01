import { Worker } from "node:worker_threads";

import {
  OWLManager,
  OWLDataFactory,
  OWLDocumentFormats,
  StreamDocumentSource,
  StreamDocumentTarget,
  StringDocumentSource,
  StringDocumentTarget,
  IRI,
  OWLObjectKind as K,
  OWL2DLProfile,
  OWLOntologyMerger,
} from "../index.js";

const prefixes = `@prefix : <urn:consumer:> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .`;
const source = (text, documentIRI = "urn:consumer:root") =>
  new StringDocumentSource(prefixes + text, { format: "turtle", documentIRI });
const root = `:root a owl:Ontology; rdfs:label "selected"; owl:imports :a .
:secondary a owl:Ontology; rdfs:label "secondary"; owl:imports :b .`;

describe("bounded RDF consumer compatibility", () => {
  it.each(["normative-v1", "java-owlapi-5.5.1"])(
    "%s recognizes an IRI used as the name of an RDFS class",
    async (behaviorProfileId) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(":root a owl:Ontology . :Volume a rdfs:Class ."),
        { parsingMode: "compatible" },
      );
      expect(
        [...ontology.getClassesInSignature()].map(({ iri }) => iri.value),
      ).toEqual(["urn:consumer:Volume"]);
    },
  );

  const classIri = "http://www.w3.org/2000/01/rdf-schema#Class";
  const typeIri = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
  const propertyIri = "http://www.w3.org/1999/02/22-rdf-syntax-ns#Property";
  const literalType = `:root a owl:Ontology . :Volume a "${classIri}" .`;
  const loadJavaType = (body, options) =>
    OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    }).loadOntologyFromOntologyDocument(
      source(`:root a owl:Ontology . ${body}`),
      options,
    );

  it.each([
    "anyType",
    "anySimpleType",
    "QName",
    "NOTATION",
    "NMTOKENS",
    "ID",
    "IDREF",
    "IDREFS",
    "ENTITY",
    "ENTITIES",
    "duration",
    "time",
    "date",
    "gYearMonth",
    "gYear",
    "gMonthYear",
    "gDay",
    "gMonth",
  ])("recognizes Java's additional XSDVocabulary entry %s", async (name) => {
    const ontology = await loadJavaType(
      `<${typeIri}> a <${propertyIri}>; rdfs:range xsd:${name} . :Volume a "catalog" .`,
      { loadAnnotationAxioms: false },
    );
    expect([
      ...ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM),
    ]).toMatchObject([
      { range: { iri: { value: "http://www.w3.org/2001/XMLSchema#" + name } } },
    ]);
    expect(
      ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM),
    ).toHaveProperty("size", 1);
  });

  it.each([true, false])(
    "retains Java axiom and header type ownership with annotations %s",
    async (loadAnnotationAxioms) => {
      const ap = `<${typeIri}> a owl:AnnotationProperty .`;
      const options = { loadAnnotationAxioms };
      const owner = await loadJavaType(
        `${ap} :x a owl:AllDifferent, xsd:string; owl:distinctMembers (:Ann :Jo) .`,
        options,
      );
      const [different] = owner.getAxiomsByType(K.DIFFERENT_INDIVIDUALS_AXIOM);
      expect(different.annotations.map((a) => a.value.value).sort()).toEqual([
        "http://www.w3.org/2001/XMLSchema#string",
        "http://www.w3.org/2002/07/owl#AllDifferent",
      ]);
      expect(owner.getAxiomsByType(K.CLASS_ASSERTION_AXIOM).size).toBe(0);
      const header = await loadJavaType(`${ap} :root a xsd:string .`, options);
      expect([
        ...header.getAxiomsByType(K.CLASS_ASSERTION_AXIOM),
      ]).toMatchObject([
        {
          classExpression: {
            iri: { value: "http://www.w3.org/2001/XMLSchema#string" },
          },
          individual: { iri: { value: "urn:consumer:root" } },
        },
      ]);
      const shared = await loadJavaType(
        `${ap} :root a owl:AllDifferent; owl:distinctMembers (:Ann :Jo); rdfs:comment "owned" .`,
        options,
      );
      expect(shared.getAnnotations().size).toBe(0);
      const [axiom] = shared.getAxiomsByType(K.DIFFERENT_INDIVIDUALS_AXIOM);
      expect(
        axiom.annotations
          .map((a) => a.value.lexicalForm ?? a.value.value)
          .sort(),
      ).toEqual(["http://www.w3.org/2002/07/owl#AllDifferent", "owned"]);
    },
  );

  it.each([true, false])(
    "keeps declaration annotations and separate reifier assertions with annotations %s",
    async (loadAnnotationAxioms) => {
      const ap = `<${typeIri}> a owl:AnnotationProperty .`;
      const declaration = `:C a owl:Class . _:ax a owl:Axiom, "tag"; owl:annotatedSource :C; owl:annotatedProperty <${typeIri}>; owl:annotatedTarget owl:Class; rdfs:comment "note" .`;
      for (const body of [ap + " " + declaration, declaration + " " + ap]) {
        const ontology = await loadJavaType(body, { loadAnnotationAxioms });
        const cls = [...ontology.getAxiomsByType(K.DECLARATION_AXIOM)].find(
          (a) => a.entity.kind === K.CLASS,
        );
        expect(
          cls.annotations
            .map((a) => a.value.lexicalForm ?? a.value.value)
            .sort(),
        ).toEqual(["http://www.w3.org/2002/07/owl#Axiom", "note", "tag"]);
      }
      const reified = await loadJavaType(
        `${ap} :C a owl:Class; rdfs:subClassOf :E .
      :ax a owl:Axiom, :D; owl:annotatedSource :C; owl:annotatedProperty rdfs:subClassOf; owl:annotatedTarget :E; rdfs:comment "owned" .`,
        { loadAnnotationAxioms },
      );
      expect([
        ...reified.getAxiomsByType(K.CLASS_ASSERTION_AXIOM),
      ]).toMatchObject([
        {
          classExpression: { iri: { value: "urn:consumer:D" } },
          individual: { iri: { value: "urn:consumer:ax" } },
        },
      ]);
      expect(
        [...reified.getAxiomsByType(K.SUBCLASS_OF_AXIOM)][0].annotations,
      ).toHaveLength(2);
    },
  );

  it.each([true, false])(
    "uses chronological Java datatype and role evidence with annotations %s",
    async (loadAnnotationAxioms) => {
      const property = `<${typeIri}>`;
      const link = `rdfs:label rdfs:subPropertyOf ${property} .`;
      const data = `${property} a owl:DatatypeProperty .`;
      const on = `owl:onProperty ${property}`;
      for (const [text, expected] of [
        [data + " " + link, true],
        [link + " " + data, loadAnnotationAxioms],
        [
          `_:r a owl:Restriction; owl:someValuesFrom xsd:string; ${on}; owl:someValuesFrom xsd:string .`,
          true,
        ],
        [
          `_:r a owl:Restriction; owl:someValuesFrom xsd:string; ${on} .`,
          false,
        ],
        [
          `:T a owl:DataRange . _:r a owl:Restriction; ${on}; owl:someValuesFrom :T .`,
          true,
        ],
        [
          `_:T a rdfs:Datatype; owl:oneOf ("abc") . _:r a owl:Restriction; ${on}; owl:someValuesFrom _:T .`,
          true,
        ],
      ]) {
        const ontology = await loadJavaType(`${text} :x a "val" .`, {
          loadAnnotationAxioms,
        });
        expect(
          ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
        ).toBe(Number(expected));
        expect(
          ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM).size,
        ).toBe(Number(!expected && loadAnnotationAxioms));
      }
      const transitive = await loadJavaType(
        `${property} a owl:TransitiveProperty; rdfs:subPropertyOf rdfs:label; rdfs:range :C .`,
        { loadAnnotationAxioms },
      );
      expect(
        transitive.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM).size,
      ).toBe(Number(loadAnnotationAxioms));
      expect(
        transitive.getAxiomsByType(K.ANNOTATION_PROPERTY_RANGE_AXIOM).size,
      ).toBe(0);
    },
  );

  it.each([true, false])(
    "uses the Java data role present before each punned range (%s)",
    async (earlier) => {
      const ranges = earlier ? "xsd:string, :T" : ":T, xsd:string";
      const ontology = await loadJavaType(
        `:T a owl:Class, rdfs:Datatype . <${typeIri}> rdfs:range ${ranges} .`,
      );
      expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
        earlier ? 2 : 1,
      );
      expect(ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM).size).toBe(
        earlier ? 0 : 1,
      );
    },
  );

  it.each([true, false])(
    "makes imported Java datatype evidence available at its own import (%s)",
    async (earlier) => {
      for (const loadAnnotationAxioms of [true, false]) {
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId: "java-owlapi-5.5.1",
          documentLoader: {
            load: (iri) =>
              source(":types a owl:Ontology . :T a rdfs:Datatype .", iri.value),
          },
        });
        const imported = ":root owl:imports :types .";
        const restriction = `:Room a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty <${typeIri}>; owl:someValuesFrom :T ] .`;
        const ontology = await manager.loadOntologyFromOntologyDocument(
          source(
            `:root a owl:Ontology . ${earlier ? imported + " " + restriction : restriction + " " + imported} :x a "val" .`,
          ),
          { loadAnnotationAxioms },
        );
        expect(
          ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
        ).toBe(Number(earlier));
        expect(
          ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM).size,
        ).toBe(Number(!earlier && loadAnnotationAxioms));
      }
    },
  );

  it.each([true, false])(
    "retains Java chronology across a merged TriG graph (%s)",
    async (repeated) => {
      const text =
        prefixes +
        `:root a owl:Ontology . :graph {
      _:r a owl:Restriction; owl:someValuesFrom xsd:string; owl:onProperty <${typeIri}> .
      ${repeated ? "_:r owl:someValuesFrom xsd:string ." : ""}
      :x a "val" . }`;
      const bytes = new TextEncoder().encode(text);
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const doc = new StreamDocumentSource(
        function* () {
          for (let offset = 0; offset < bytes.length; offset += 7)
            yield bytes.subarray(offset, offset + 7);
        },
        { format: "trig", documentIRI: "urn:consumer:root" },
      );
      const ontology = await manager.loadOntologyFromOntologyDocument(doc, {
        rdfDatasetGraphPolicy: "merge",
        loadAnnotationAxioms: false,
      });
      expect(
        ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
      ).toBe(Number(repeated));
    },
  );

  it.each([true, false])(
    "resolves Java datatype evidence at the RDF/XML import (%s)",
    async (earlier) => {
      const imported =
        '<owl:Ontology rdf:about="urn:consumer:root"><owl:imports rdf:resource="urn:consumer:types"/></owl:Ontology>';
      const restriction = `<owl:Restriction rdf:nodeID="r"><owl:onProperty rdf:resource="${typeIri}"/><owl:someValuesFrom rdf:resource="urn:consumer:T"/></owl:Restriction>`;
      const text = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:owl="http://www.w3.org/2002/07/owl#">
       ${earlier ? imported + restriction : restriction + imported}
       <rdf:Description rdf:about="urn:consumer:x"><rdf:type>val</rdf:type></rdf:Description>
    </rdf:RDF>`;
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          load: (iri) =>
            source(":types a owl:Ontology . :T a rdfs:Datatype .", iri.value),
        },
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(text, {
          format: "rdfxml",
          documentIRI: "urn:consumer:root",
        }),
        { loadAnnotationAxioms: false },
      );
      expect(
        ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
      ).toBe(Number(earlier));
    },
  );

  const typeProperty = `<${typeIri}>`;
  const declaredType = `${typeProperty} a owl:AnnotationProperty .`;
  const toType = `:p rdfs:subPropertyOf ${typeProperty} .`;
  const fromType = `${typeProperty} a owl:DatatypeProperty; rdfs:subPropertyOf :p .`;

  it.each([":T, xsd:string", ":T, xsd:string, :T"])(
    "dispatches each physical Java range once in %s",
    async (ranges) => {
      const ontology = await loadJavaType(
        `:T a owl:Class, rdfs:Datatype . ${typeProperty} rdfs:range ${ranges} .`,
      );
      expect([
        ...ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM),
      ]).toMatchObject([{ range: { iri: { value: "urn:consumer:T" } } }]);
      expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
        1,
      );
    },
  );

  it.each([
    ["owl:Thing, :U, :D", true],
    [":U, owl:Thing, :D", true],
    [":U, :D, owl:Thing", true],
    [":D, owl:Thing, :U", true],
    [":D, :U, owl:Thing", false],
  ])(
    "retains the role inherited by a Java range in %s",
    async (ranges, objectRange) => {
      const ontology = await loadJavaType(
        `:q rdfs:range xsd:string, :D . ${typeProperty} rdfs:range ${ranges} .`,
      );
      const kind = objectRange
        ? K.OBJECT_PROPERTY_RANGE_AXIOM
        : K.DATA_PROPERTY_RANGE_AXIOM;
      expect(
        [...ontology.getAxiomsByType(kind)].map((a) => a.range.iri.value),
      ).toContain("urn:consumer:U");
      expect(ontology.getAxiomCount()).toBe(5);
    },
  );

  it.each([true, false])(
    "retains Java logical annotations when the reifier is the header (%s)",
    async (loadAnnotationAxioms) => {
      const reifier = (
        subject,
        note,
      ) => `${subject} a owl:Axiom; owl:annotatedSource :C;
      owl:annotatedProperty rdfs:subClassOf; owl:annotatedTarget :B; rdfs:comment "${note}" .`;
      for (const second of [false, true]) {
        const ontology = await loadJavaType(
          `:C rdfs:subClassOf :B . :N rdfs:label "standalone" .
        ${reifier(":root", "owned")} ${second ? reifier(":other", "other") : ""}`,
          { loadAnnotationAxioms },
        );
        expect(ontology.getAnnotations().size).toBe(0);
        expect(
          [...ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM)]
            .map((a) => a.annotations.map((x) => x.value.lexicalForm))
            .sort(),
        ).toEqual(second ? [["other"], ["owned"]] : [["owned"]]);
        expect(
          ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM).size,
        ).toBe(Number(loadAnnotationAxioms));
      }
    },
  );

  it.each([true, false])(
    "counts only annotated siblings of a Java header reifier at the axiom limit (%s)",
    async (loadAnnotationAxioms) => {
      const links = `a owl:Axiom; owl:annotatedSource :C;
        owl:annotatedProperty rdfs:subClassOf; owl:annotatedTarget :B`;
      const header = `:root ${links}; rdfs:comment "owned" .`;
      const sibling = `:other ${links} .`;
      const options = { loadAnnotationAxioms, maxAxioms: 1 };
      const load = (reifiers) =>
        loadJavaType(`:C rdfs:subClassOf :B . ${reifiers}`, options);
      for (const body of [`${header} ${sibling}`, `${sibling} ${header}`]) {
        const ontology = await load(body);
        expect(ontology.getAnnotations().size).toBe(0);
        expect([
          ...ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM),
        ]).toMatchObject([
          { annotations: [{ value: { lexicalForm: "owned" } }] },
        ]);
      }
      const bare = await load(`:root ${links} . ${sibling}`);
      expect([...bare.getAxiomsByType(K.SUBCLASS_OF_AXIOM)]).toMatchObject([
        { annotations: [] },
      ]);
      await expect(
        load(`${header} :other ${links}; rdfs:comment "second" .`),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
      });
    },
  );

  it.each([true, false])(
    "does not infer a Java data property solely from a facet literal (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `:q rdfs:range _:r . _:r owl:onDatatype :Custom; xsd:pattern ".*" . :x :q "tag" .`,
        { loadAnnotationAxioms },
      );
      expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
        0,
      );
      expect(
        ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
      ).toBe(0);
      expect(
        [...ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM)]
          .map((a) => a.value.lexicalForm)
          .sort(),
      ).toEqual(loadAnnotationAxioms ? [".*", "tag"] : []);
    },
  );

  it.each([true, false])(
    "retains Java RDF facet names independently of datatype validation (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `:p a owl:DatatypeProperty; rdfs:range [
      a rdfs:Datatype; owl:onDatatype xsd:decimal; xsd:minInclusive 1; xsd:totalDigits 2 ] .`,
        { loadAnnotationAxioms },
      );
      const [range] = ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM);
      expect(
        range.range.facetRestrictions
          .map(({ facet, value }) => [facet.value, value.lexicalForm])
          .sort(),
      ).toEqual([
        ["http://www.w3.org/2001/XMLSchema#minInclusive", "1"],
        ["http://www.w3.org/2001/XMLSchema#totalDigits", "2"],
      ]);
      expect(ontology.getAxiomCount()).toBe(2);
    },
  );

  const dataComplement = "[owl:datatypeComplementOf xsd:string]";
  const classComplement = "[owl:complementOf :C]";
  it.each([
    `${dataComplement}, ${classComplement}`,
    `${classComplement}, ${dataComplement}`,
  ])(
    "dispatches each anonymous Java range independently in %s",
    async (ranges) => {
      const ontology = await loadJavaType(`:p rdfs:range ${ranges} .`);
      expect([
        ...ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM),
      ]).toMatchObject([{ range: { kind: K.DATA_COMPLEMENT_OF } }]);
      expect([
        ...ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM),
      ]).toMatchObject([{ range: { kind: K.OBJECT_COMPLEMENT_OF } }]);
    },
  );

  it("keeps an anonymous Java data range separate from inverse evidence", async () => {
    const ontology = await loadJavaType(
      `:p a <${propertyIri}>; rdfs:range ${dataComplement}; owl:inverseOf :s .`,
    );
    expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(1);
    expect(
      ontology.getAxiomsByType(K.INVERSE_OBJECT_PROPERTIES_AXIOM).size,
    ).toBe(1);
  });

  const sharedWitness = ":q rdfs:range xsd:string, :D .";
  const sharedTargets = `${typeProperty} rdfs:range :C, :D .`;
  it.each([
    [`${sharedWitness} ${sharedTargets}`, 4],
    [`${sharedTargets} ${sharedWitness}`, 3],
    [`${sharedTargets} ${sharedWitness} ${typeProperty} rdfs:range :D .`, 4],
    [`:q rdfs:range :D, xsd:string . ${sharedTargets}`, 3],
  ])(
    "replays the active Java datatype at each range occurrence in %s",
    async (body, count) => {
      const ontology = await loadJavaType(`${toType} ${body}`);
      expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
        count,
      );
      expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(
        Number(count === 4),
      );
      expect(ontology.getAxiomCount()).toBe(5);
    },
  );

  it.each([true, false])(
    "uses indexed Java class evidence before typing a literal rdf:type (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `:C a rdfs:Class . _:r owl:datatypeComplementOf :C .
      ${typeProperty} rdfs:range :C . :x a "tag" .`,
        { loadAnnotationAxioms },
      );
      expect(ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM).size).toBe(
        1,
      );
      expect(
        ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
      ).toBe(0);
      expect(ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM).size).toBe(
        Number(loadAnnotationAxioms),
      );
    },
  );

  it.each([
    [":C a owl:Class . :q rdfs:range :C, xsd:string, :D .", 1],
    [":q rdfs:range :C, xsd:string, :D . :C a owl:Class .", 2],
    [":q rdfs:range :C, xsd:string . :C a owl:Class . :q rdfs:range :D .", 2],
  ])(
    "respects the position of Java class declarations in %s",
    async (body, count) => {
      const ontology = await loadJavaType(body);
      expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
        count,
      );
      expect(ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM).size).toBe(
        3 - count,
      );
    },
  );

  it.each([
    [`[a owl:Class; owl:complementOf :C], ${dataComplement}, :D`, 1],
    [`${classComplement}, ${dataComplement}, :D`, 1],
    [`${dataComplement}, :D, [a owl:Class; owl:complementOf :C]`, 2],
  ])(
    "counts anonymous Java class witnesses when sharing %s",
    async (ranges, count) => {
      const ontology = await loadJavaType(
        `:p a <${propertyIri}>; rdfs:range ${ranges} .`,
      );
      expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
        count,
      );
      expect(ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM).size).toBe(
        3 - count,
      );
    },
  );

  it.each([true, false])(
    "does not decode a Java literal as a restrictions list (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        ':p rdfs:range [owl:onDatatype xsd:string; owl:withRestrictions "bad"] .',
        { loadAnnotationAxioms },
      );
      expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
        0,
      );
    },
  );

  it.each([true, false])(
    "keeps an AllDifferent comment on its Java axiom and off the header (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        ':root a owl:AllDifferent; owl:distinctMembers (:Ann :Jo); rdfs:comment "owned" .',
        { loadAnnotationAxioms },
      );
      expect(ontology.getAnnotations().size).toBe(0);
      expect([
        ...ontology.getAxiomsByType(K.DIFFERENT_INDIVIDUALS_AXIOM),
      ]).toMatchObject([
        { annotations: [{ value: { lexicalForm: "owned" } }] },
      ]);
    },
  );

  it.each([true, false])(
    "retains Java legacy facet restrictions on linked ranges (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `${toType} ${typeProperty} rdfs:range _:r .
      _:r owl:onDatatype xsd:string; xsd:minLength 1; xsd:maxLength 3 .`,
        { loadAnnotationAxioms },
      );
      const [range] = ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM);
      expect(
        range.range.facetRestrictions
          .map(({ facet, value }) => [facet.value, value.lexicalForm])
          .sort(),
      ).toEqual([
        ["http://www.w3.org/2001/XMLSchema#maxLength", "3"],
        ["http://www.w3.org/2001/XMLSchema#minLength", "1"],
      ]);
      expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(1);
      expect(ontology.getAxiomCount()).toBe(2);
    },
  );

  const pendingOf = (manager, ontology) =>
    manager
      .getOntologyFormat(ontology)
      .getOntologyLoaderMetaData()
      .getUnparsedTriples();
  const namedTerm = (value) => ({ termType: "NamedNode", value });
  const owlNS = "http://www.w3.org/2002/07/owl#";
  const javaOptions = { behaviorProfileId: "java-owlapi-5.5.1" };
  const linkedRange = (suffix) =>
    source(`:root a owl:Ontology . ${toType} ${typeProperty} rdfs:range _:r .
      _:r owl:onDatatype xsd:string${suffix} .`);
  const noteSuffix = '; rdfs:label "note"';
  const xsdNS = "http://www.w3.org/2001/XMLSchema#";
  it.each(["", noteSuffix, "; xsd:minLength 1"])(
    "retains Java ordinary range facets separately from annotations (%s)",
    async (suffix) => {
      for (const loadAnnotationAxioms of [true, false]) {
        const manager = OWLManager.createOWLOntologyManager(javaOptions);
        const ontology = await manager.loadOntologyFromOntologyDocument(
          linkedRange(suffix),
          { parsingMode: "compatible", loadAnnotationAxioms },
        );
        const facets =
          suffix === "; xsd:minLength 1"
            ? [
                [
                  "OWLFacetRestriction",
                  ["IRI", xsdNS + "minLength"],
                  [
                    "OWLLiteral",
                    "1",
                    "",
                    ["OWLDatatype", ["IRI", xsdNS + "integer"]],
                  ],
                ],
              ]
            : [];
        const property = ["OWLDataProperty", ["IRI", typeIri]];
        const expected = [
          [
            "OWLDataPropertyRangeAxiom",
            property,
            [
              "OWLDatatypeRestriction",
              ["OWLDatatype", ["IRI", xsdNS + "string"]],
              facets,
            ],
            [],
          ],
          [
            "OWLSubDataPropertyOfAxiom",
            ["OWLDataProperty", ["IRI", "urn:consumer:p"]],
            property,
            [],
          ],
        ];
        if (loadAnnotationAxioms && suffix === noteSuffix)
          expected.push([
            "OWLAnnotationAssertionAxiom",
            [
              "OWLAnnotationProperty",
              ["IRI", "http://www.w3.org/2000/01/rdf-schema#label"],
            ],
            [
              "OWLAnonymousIndividual",
              expect.any(String),
              expect.stringMatching(/_a_r$/),
            ],
            [
              "OWLLiteral",
              "note",
              "",
              ["OWLDatatype", ["IRI", xsdNS + "string"]],
            ],
            [],
          ]);
        expect(ontology.getAxiomCount()).toBe(expected.length);
        expect(
          [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
        ).toEqual(expect.arrayContaining(expected));
        expect(pendingOf(manager, ontology)).toEqual([]);
        if (facets.length) continue;
        for (const format of [
          OWLDocumentFormats.TURTLE,
          OWLDocumentFormats.RDF_XML,
        ]) {
          let opened = false;
          const sink = new StreamDocumentTarget(() => {
            opened = true;
          });
          const target = new StringDocumentTarget();
          for (const output of [sink, target])
            await expect(
              manager.saveOntology(ontology, format, output),
            ).rejects.toMatchObject({
              code: "ONTOLOGY_STORAGE_FAILED",
              reason: "ONTOLOGY_NOT_REPRESENTABLE",
            });
          expect(opened).toBe(false);
          expect(target.toString()).toBe("");
        }
      }
    },
  );
  it.each(["()", "_:missing"])(
    "keeps physical validation for an explicit facet list %s",
    async (list) => {
      const manager = OWLManager.createOWLOntologyManager(javaOptions);
      await expect(
        manager.loadOntologyFromOntologyDocument(
          linkedRange("; owl:withRestrictions " + list),
          { parsingMode: "compatible" },
        ),
      ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
    },
  );
  it("respects the supplied factory minimum for an ordinary range without facets", async () => {
    let calls = 0;
    class Supplied extends OWLDataFactory {
      getOWLDatatypeRestriction(...args) {
        calls++;
        return super.getOWLDatatypeRestriction(...args);
      }
    }
    const manager = OWLManager.createOWLOntologyManager({
      ...javaOptions,
      dataFactory: new Supplied(javaOptions),
    });
    await expect(
      manager.loadOntologyFromOntologyDocument(linkedRange(noteSuffix), {
        parsingMode: "compatible",
      }),
    ).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      predicate: owlNS + "withRestrictions",
      observed: 0,
    });
    expect(calls).toBe(0);
  });

  it("retains existing Java endpoint evidence when a different restriction slot is cleared", async () => {
    const ontology = await loadJavaType(`${typeProperty} rdfs:subPropertyOf :p .
      _:r owl:onProperty :p; owl:someValuesFrom xsd:string;
        owl:onProperty ${typeProperty}, _:z; owl:someValuesFrom xsd:int .`);
    expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(1);
  });

  it.each([true, false])(
    "keeps an anonymous Java datatype range local to its generic property (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `:p a <${propertyIri}>; rdfs:subPropertyOf :s; rdfs:range [owl:datatypeComplementOf xsd:string] .`,
        { loadAnnotationAxioms },
      );
      expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
        1,
      );
      expect(
        ontology.getAxiomsByType(K.SUB_ANNOTATION_PROPERTY_AXIOM).size,
      ).toBe(Number(loadAnnotationAxioms));
      expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(0);
    },
  );

  it.each([
    "[owl:complementOf :C], xsd:string",
    "xsd:string, [owl:complementOf :C]",
  ])("keeps Java class evidence for anonymous ranges %s", async (ranges) => {
    const ontology = await loadJavaType(
      `${toType} :p a owl:ObjectProperty . ${typeProperty} rdfs:range ${ranges} .`,
    );
    expect(ontology.getAxiomsByType(K.SUB_OBJECT_PROPERTY_AXIOM).size).toBe(1);
    expect(ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM).size).toBe(
      1,
    );
    expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(1);
  });

  it.each([
    ["owl:Thing, :D", 0],
    [":D, owl:Thing", 1],
  ])(
    "uses the Java role available at each punned range in %s",
    async (ranges, count) => {
      const ontology = await loadJavaType(
        `${fromType} :D a owl:Class, rdfs:Datatype . :p rdfs:range ${ranges} .`,
      );
      expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
        count,
      );
      expect(ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM).size).toBe(
        2 - count,
      );
      expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(1);
    },
  );

  it("keeps Java range-specific role decisions out of unrelated restriction fillers", async () => {
    const ontology =
      await loadJavaType(`${fromType} :p rdfs:range xsd:string . :D a owl:Class, owl:DataRange .
      :C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :D ] .`);
    expect([...ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM)]).toMatchObject([
      { superClass: { kind: K.OBJECT_SOME_VALUES_FROM } },
    ]);
  });

  it.each([
    [":C, :D", 1],
    [":D, :C", 0],
    [":C, xsd:string", 0],
    ["xsd:string, :C", 0],
  ])(
    "distinguishes direct and shared Java datatype evidence for %s",
    async (ranges, objects) => {
      const ontology = await loadJavaType(
        `${toType} ${typeProperty} rdfs:range ${ranges} . :q rdfs:range xsd:string, :D .`,
      );
      expect(ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM).size).toBe(
        objects,
      );
      expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
        4 - objects,
      );
      expect(ontology.getAxiomsByType(K.SUB_OBJECT_PROPERTY_AXIOM).size).toBe(
        objects,
      );
      expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(
        1 - objects,
      );
    },
  );

  it.each([
    ["owl:Thing, xsd:string, :D", false],
    ["xsd:string, owl:Thing, :D", false],
    ["xsd:string, :D, owl:Thing", true],
  ])(
    "shares Java datatype evidence only while the contributor has its data role in %s",
    async (ranges, data) => {
      for (const loadAnnotationAxioms of [true, false]) {
        const ontology = await loadJavaType(
          `${typeProperty} a owl:ObjectProperty; rdfs:range :D .
        rdfs:label rdfs:range ${ranges} . :x a "tag" .`,
          { loadAnnotationAxioms },
        );
        expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
          Number(data),
        );
        expect(
          ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM).size,
        ).toBe(Number(!data));
        expect(
          ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
        ).toBe(Number(data));
        expect(
          ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM).size,
        ).toBe(Number(!data && loadAnnotationAxioms));
      }
    },
  );

  it.each(["onDatatype", "datatypeComplementOf"])(
    "ignores literal owl:%s targets as Java datatype evidence",
    async (predicate) => {
      for (const loadAnnotationAxioms of [true, false]) {
        const ontology = await loadJavaType(
          `${typeProperty} rdfs:range [owl:${predicate} "x"] . :x a "tag" .`,
          { loadAnnotationAxioms },
        );
        expect(
          ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
        ).toBe(0);
        expect(
          [...ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM)].filter(
            (a) => a.property.iri.value === typeIri,
          ),
        ).toHaveLength(Number(loadAnnotationAxioms));
      }
    },
  );

  it.each([true, false])(
    "preserves Java header ownership for punned literal labels (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `${declaredType} rdfs:label a owl:ObjectProperty .
      :root a "tag"; rdfs:label "z" . :n a owl:Annotation, xsd:string;
      owl:annotatedSource :root; owl:annotatedProperty rdfs:comment; owl:annotatedTarget "v" .`,
        { loadAnnotationAxioms },
      );
      expect(
        [...ontology.getAnnotations()].map((a) => a.value.lexicalForm).sort(),
      ).toEqual(["tag", "z"]);
      expect(ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM).size).toBe(0);
      expect(ontology.getAxiomCount()).toBe(2);
    },
  );

  it.each([true, false])(
    "retains unmatched resource types beside special Java header literals (%s)",
    async (loadAnnotationAxioms) => {
      const child = `:n a owl:Annotation, xsd:string; owl:annotatedSource :root;
      owl:annotatedProperty rdfs:comment; owl:annotatedTarget "v" .`;
      for (const header of ['a "tag"', 'owl:versionIRI "tag"']) {
        const ontology = await loadJavaType(
          `${declaredType} :root ${header} . ${child}`,
          { loadAnnotationAxioms },
        );
        expect([
          ...ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM),
        ]).toMatchObject([
          {
            individual: { iri: { value: "urn:consumer:n" } },
            classExpression: {
              iri: { value: "http://www.w3.org/2001/XMLSchema#string" },
            },
          },
        ]);
        expect([...ontology.getAnnotations()]).toMatchObject([
          { value: { lexicalForm: "tag" }, annotations: [] },
        ]);
        const owned = await loadJavaType(
          `${declaredType} :root ${header}; rdfs:label "z" . ${child}`,
          { loadAnnotationAxioms },
        );
        expect(owned.getAxiomsByType(K.CLASS_ASSERTION_AXIOM).size).toBe(0);
      }
    },
  );

  it.each([
    ["[ owl:datatypeComplementOf xsd:string ] .", 1],
    [":D . :q rdfs:range xsd:string, :D .", 3],
  ])(
    "shares Java datatype range and link evidence for %s",
    async (range, count) => {
      for (const loadAnnotationAxioms of [true, false]) {
        const ontology = await loadJavaType(
          `:p rdfs:subPropertyOf ${typeProperty} .
      ${typeProperty} a owl:DatatypeProperty; rdfs:range ${range}`,
          { loadAnnotationAxioms },
        );
        expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(
          1,
        );
        expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
          count,
        );
        expect(ontology.getAxiomCount()).toBe(count + 2);
      }
    },
  );

  it("recognizes an anonymous Java datatype restriction before link dispatch", async () => {
    const ontology = await loadJavaType(
      `:p rdfs:subPropertyOf ${typeProperty} .
       ${typeProperty} a owl:DatatypeProperty; rdfs:range [
         owl:onDatatype xsd:string; owl:withRestrictions ( [ xsd:length "1"^^xsd:integer ] )
       ] .`,
      { loadAnnotationAxioms: false },
    );
    expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(1);
    expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(1);
  });

  it.each([
    [
      "rdfs:range [ owl:datatypeComplementOf xsd:string ] .",
      K.SUB_DATA_PROPERTY_AXIOM,
      1,
    ],
    [
      "a owl:ObjectProperty; rdfs:range :D . :q rdfs:range xsd:string, :D .",
      K.SUB_OBJECT_PROPERTY_AXIOM,
      3,
    ],
  ])(
    "retains a Java range witness separately from the link role for %s",
    async (body, link, count) => {
      for (const loadAnnotationAxioms of [true, false]) {
        const ontology = await loadJavaType(
          `:p rdfs:subPropertyOf ${typeProperty} .
      ${typeProperty} ${body} :x a "tag" .`,
          { loadAnnotationAxioms },
        );
        expect(ontology.getAxiomsByType(link).size).toBe(1);
        expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(
          count,
        );
        expect(
          ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
        ).toBe(1);
      }
    },
  );

  it.each([
    [
      "DatatypeProperty",
      "ObjectProperty",
      K.SUB_DATA_PROPERTY_AXIOM,
      K.DATA_PROPERTY_RANGE_AXIOM,
    ],
    [
      "ObjectProperty",
      "DatatypeProperty",
      K.SUB_OBJECT_PROPERTY_AXIOM,
      K.OBJECT_PROPERTY_RANGE_AXIOM,
    ],
  ])(
    "uses the Java role inherited from owl:%s before a second declaration",
    async (first, second, link, range) => {
      for (const loadAnnotationAxioms of [true, false]) {
        const ontology = await loadJavaType(
          `${typeProperty} a owl:${first}; rdfs:subPropertyOf :p .
        ${typeProperty} a owl:${second} . :D a owl:Class, rdfs:Datatype . :p rdfs:range :D .`,
          { loadAnnotationAxioms },
        );
        expect(ontology.getAxiomsByType(link).size).toBe(1);
        expect(ontology.getAxiomsByType(range).size).toBe(1);
      }
    },
  );

  it.each([true, false])(
    "replays a repeated Java restriction property before the datatype witness (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `${typeProperty} rdfs:subPropertyOf :p .
      _:r owl:onProperty ${typeProperty}, :p, ${typeProperty}; owl:someValuesFrom xsd:string . :x a "tag" .`,
        { loadAnnotationAxioms },
      );
      expect([
        ...ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM),
      ]).toMatchObject([
        {
          property: { iri: { value: typeIri } },
          value: { lexicalForm: "tag" },
        },
      ]);
      expect(
        ontology.getAxiomsByType(K.SUB_ANNOTATION_PROPERTY_AXIOM).size,
      ).toBe(Number(loadAnnotationAxioms));
    },
  );

  it.each([true, false])(
    "replaces a named Java restriction slot with an anonymous property (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `${typeProperty} rdfs:subPropertyOf :p; a owl:DatatypeProperty .
      _:r owl:onProperty :p, _:q; owl:someValuesFrom xsd:string .`,
        { loadAnnotationAxioms },
      );
      expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(0);
      expect(
        ontology.getAxiomsByType(K.SUB_ANNOTATION_PROPERTY_AXIOM).size,
      ).toBe(Number(loadAnnotationAxioms));
    },
  );

  it.each([true, false])(
    "consumes all owned Java reifier types before publishing RDF metadata (%s)",
    async (loadAnnotationAxioms) => {
      for (const body of [
        `:n a owl:Axiom, owl:Annotation, xsd:string; owl:annotatedSource :x;
        owl:annotatedProperty rdfs:subClassOf; owl:annotatedTarget :C .`,
        `:x rdfs:label "v" . :ax a owl:Axiom, xsd:string; owl:annotatedSource :x;
        owl:annotatedProperty rdfs:label; owl:annotatedTarget "v" .`,
      ]) {
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId: "java-owlapi-5.5.1",
        });
        const ontology = await manager.loadOntologyFromOntologyDocument(
          source(`:root a owl:Ontology . ${declaredType} ${body}`),
          { loadAnnotationAxioms },
        );
        expect(
          manager
            .getOntologyFormat(ontology)
            .getOntologyLoaderMetaData()
            .getUnparsedTriples(),
        ).toHaveLength(0);
        expect(ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM).size).toBe(0);
      }
    },
  );

  it.each([
    ["datatype range", ":p rdfs:range xsd:string .", K.SUB_DATA_PROPERTY_AXIOM],
    ["class range", ":p rdfs:range :C .", K.SUB_OBJECT_PROPERTY_AXIOM],
    [
      "early property",
      ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom xsd:string ] .",
      K.SUB_DATA_PROPERTY_AXIOM,
    ],
    [
      "late property",
      ":C rdfs:subClassOf [ a owl:Restriction; owl:someValuesFrom xsd:string; owl:onProperty :p ] .",
      K.SUB_ANNOTATION_PROPERTY_AXIOM,
    ],
  ])(
    "replays Java superproperty evidence with %s",
    async (_, evidence, kind) => {
      for (const loadAnnotationAxioms of [true, false]) {
        const ontology = await loadJavaType(
          `${typeProperty} rdfs:subPropertyOf :p; a owl:DatatypeProperty . ${evidence}`,
          { loadAnnotationAxioms },
        );
        const expected =
          loadAnnotationAxioms || kind !== K.SUB_ANNOTATION_PROPERTY_AXIOM;
        expect(ontology.getAxiomsByType(kind).size).toBe(Number(expected));
        expect(ontology.getAxiomCount()).toBe(2 + Number(expected));
      }
    },
  );

  it.each([true, false])(
    "uses a Java rdf:type range without backdating the subproperty declaration (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `:p rdfs:subPropertyOf ${typeProperty}; a owl:ObjectProperty .
       ${typeProperty} rdfs:range xsd:string .`,
        { loadAnnotationAxioms },
      );
      expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(1);
      expect(ontology.getAxiomsByType(K.SUB_OBJECT_PROPERTY_AXIOM).size).toBe(
        0,
      );
    },
  );

  it.each([true, false])(
    "retains Java inverse evidence on both link endpoints (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `:q owl:inverseOf ${typeProperty} . ${typeProperty} a owl:DatatypeProperty .
       :p a owl:ObjectProperty; rdfs:subPropertyOf ${typeProperty} .`,
        { loadAnnotationAxioms },
      );
      expect(ontology.getAxiomsByType(K.SUB_OBJECT_PROPERTY_AXIOM).size).toBe(
        1,
      );
      expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(0);
      expect(ontology.getAxiomCount()).toBe(4);
    },
  );

  it("uses inverse roles at the Java link's source position", async () => {
    const inverse = ":q owl:inverseOf :p .";
    const link = `${typeProperty} rdfs:subPropertyOf :p .`;
    for (const [body, kind] of [
      [`${link} ${inverse}`, K.SUB_DATA_PROPERTY_AXIOM],
      [`${inverse} ${link}`, K.SUB_OBJECT_PROPERTY_AXIOM],
    ]) {
      const ontology = await loadJavaType(
        `${typeProperty} a owl:DatatypeProperty . ${body}`,
      );
      expect(ontology.getAxiomsByType(kind).size).toBe(1);
      expect(ontology.getAxiomCount()).toBe(3);
    }
  });

  const nestedType = `:n a owl:Annotation, xsd:string; owl:annotatedSource :ax;
    owl:annotatedProperty rdfs:comment; owl:annotatedTarget "c" .`;
  it.each([true, false])(
    "waits for detached Java subclass owners before replaying types (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `${declaredType} ${nestedType}
       :ax a owl:Axiom; owl:annotatedSource :x; owl:annotatedProperty rdfs:subClassOf;
         owl:annotatedTarget [ a owl:Restriction; owl:onProperty :p; owl:hasSelf true ]; rdfs:comment "c" .`,
        { loadAnnotationAxioms },
      );
      expect(ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM).size).toBe(0);
      const [subclass] = ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM);
      expect(
        subclass.annotations.flatMap((annotation) => annotation.annotations),
      ).toMatchObject([
        { value: { value: "http://www.w3.org/2001/XMLSchema#string" } },
      ]);
    },
  );

  it.each([true, false])(
    "retains Java annotation ownership independently of publication (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `${declaredType} ${nestedType}
       :x rdfs:label "v" . :ax a owl:Axiom; owl:annotatedSource :x;
         owl:annotatedProperty rdfs:label; owl:annotatedTarget "v"; rdfs:comment "c" .`,
        { loadAnnotationAxioms },
      );
      expect(ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM).size).toBe(0);
      expect(ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM).size).toBe(
        Number(loadAnnotationAxioms),
      );
    },
  );

  it.each([
    "owl:Axiom",
    "owl:Axiom, owl:Annotation",
    "owl:Annotation, owl:Axiom",
    "owl:Annotation",
  ])(
    "keeps Java reifier ownership distinct for a node typed %s",
    async (markers) => {
      for (const loadAnnotationAxioms of [true, false])
        for (const note of ["", '; rdfs:comment "note"']) {
          const manager = OWLManager.createOWLOntologyManager(javaOptions);
          const ontology = await manager.loadOntologyFromOntologyDocument(
            source(`:root a owl:Ontology . ${declaredType}
      :n a ${markers}, xsd:string; owl:annotatedSource :x;
        owl:annotatedProperty rdfs:subClassOf; owl:annotatedTarget :C ${note} .`),
            { parsingMode: "compatible", loadAnnotationAxioms },
          );
          const expected = [
            [
              "OWLDeclarationAxiom",
              ["OWLAnnotationProperty", ["IRI", typeIri]],
              [],
            ],
          ];
          const pending = [];
          if (markers === "owl:Annotation") {
            expected.push([
              "OWLClassAssertionAxiom",
              ["OWLClass", ["IRI", xsdNS + "string"]],
              ["OWLNamedIndividual", ["IRI", "urn:consumer:n"]],
              [],
            ]);
            const edge = (property, object) => ({
              subject: namedTerm("urn:consumer:n"),
              predicate: namedTerm(property),
              object,
            });
            pending.push(
              edge(owlNS + "annotatedSource", namedTerm("urn:consumer:x")),
              edge(
                owlNS + "annotatedProperty",
                namedTerm("http://www.w3.org/2000/01/rdf-schema#subClassOf"),
              ),
              edge(owlNS + "annotatedTarget", namedTerm("urn:consumer:C")),
            );
            if (note)
              pending.push(
                edge("http://www.w3.org/2000/01/rdf-schema#comment", {
                  termType: "Literal",
                  value: "note",
                  language: "",
                  datatype: namedTerm(xsdNS + "string"),
                }),
              );
          }
          expect(ontology.getAxiomCount()).toBe(expected.length);
          expect(
            [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
          ).toEqual(expect.arrayContaining(expected));
          const actual = pendingOf(manager, ontology);
          expect(actual).toHaveLength(pending.length);
          expect(actual).toEqual(expect.arrayContaining(pending));
        }
    },
  );

  it.each(["rdfs:label", "rdfs:comment"])(
    "consumes unmatched Java header reifiers for %s without attaching them",
    async (property) => {
      const attachment = `:n a owl:Annotation, xsd:string; owl:annotatedSource :root;
        owl:annotatedProperty ${property}; owl:annotatedTarget "v" .`;
      const ontology = await loadJavaType(
        `${declaredType} :root rdfs:label "z" . ${attachment}`,
      );
      expect(ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM).size).toBe(0);
      expect([...ontology.getAnnotations()]).toMatchObject([
        { value: { lexicalForm: "z" }, annotations: [] },
      ]);
      const unowned = await loadJavaType(`${declaredType} ${attachment}`);
      expect(unowned.getAxiomsByType(K.CLASS_ASSERTION_AXIOM).size).toBe(1);
    },
  );

  it.each([true, false])(
    "retains independent resource types on unclaimed Java annotation reifiers (%s)",
    async (loadAnnotationAxioms) => {
      for (const owner of [":x", ":root"]) {
        const ontology = await loadJavaType(
          `${declaredType}
        ${owner} rdfs:label "v" . :n a owl:Annotation, xsd:string ;
          owl:annotatedSource ${owner}; owl:annotatedProperty rdfs:label; owl:annotatedTarget "v" .
      `,
          { loadAnnotationAxioms },
        );
        const types = [...ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM)];
        const datatype = "http://www.w3.org/2001/XMLSchema#string";
        if (owner === ":x") {
          expect(types).toMatchObject([
            {
              individual: { iri: { value: "urn:consumer:n" } },
              classExpression: { iri: { value: datatype } },
            },
          ]);
          expect(
            ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM).size,
          ).toBe(Number(loadAnnotationAxioms));
        } else {
          expect(types).toHaveLength(0);
          expect([...ontology.getAnnotations()]).toMatchObject([
            { annotations: [{ value: { value: datatype } }] },
          ]);
        }
      }
    },
  );

  it.each([true, false])(
    "uses logical roles before propagating a punned Java import's annotation role (%s)",
    async (loadAnnotationAxioms) => {
      for (const [role, kind] of [
        ["DatatypeProperty", K.SUB_DATA_PROPERTY_AXIOM],
        ["ObjectProperty", K.SUB_OBJECT_PROPERTY_AXIOM],
      ]) {
        for (const statement of [
          `${typeProperty} rdfs:subPropertyOf :p`,
          `:p rdfs:subPropertyOf ${typeProperty}`,
        ]) {
          const manager = OWLManager.createOWLOntologyManager({
            behaviorProfileId: "java-owlapi-5.5.1",
            documentLoader: {
              load: (iri) =>
                source(
                  `:types a owl:Ontology . :p a owl:AnnotationProperty, owl:${role} .`,
                  iri.value,
                ),
            },
          });
          const ontology = await manager.loadOntologyFromOntologyDocument(
            source(`
          :root a owl:Ontology; owl:imports :types . ${statement} .
          ${typeProperty} rdfs:range xsd:string . :x a "v" .
        `),
            { loadAnnotationAxioms },
          );
          expect(ontology.getAxiomsByType(kind).size).toBe(1);
          expect(
            ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size,
          ).toBe(1);
          expect([
            ...ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM),
          ]).toMatchObject([
            {
              property: { iri: { value: typeIri } },
              value: { lexicalForm: "v" },
            },
          ]);
        }
      }
    },
  );

  it.each([true, false])(
    "preserves the Java role acquired at each subproperty link (%s)",
    async (loadAnnotationAxioms) => {
      const some = `_:r a owl:Restriction; owl:onProperty ${typeProperty}; owl:someValuesFrom xsd:string .`;
      const link = `:o rdfs:subPropertyOf ${typeProperty} .`;
      for (const [statements, kind] of [
        [link + " " + some, K.SUB_OBJECT_PROPERTY_AXIOM],
        [some + " " + link, K.SUB_DATA_PROPERTY_AXIOM],
      ]) {
        const ontology = await loadJavaType(
          ":o a owl:ObjectProperty . " + statements,
          { loadAnnotationAxioms },
        );
        expect([...ontology.getAxiomsByType(kind)]).toMatchObject([
          {
            subProperty: { iri: { value: "urn:consumer:o" } },
            superProperty: { iri: { value: typeIri } },
          },
        ]);
      }
    },
  );

  it.each(["DatatypeProperty", "ObjectProperty"])(
    "uses a shared logical role for a punned Java superproperty (%s)",
    async (role) => {
      const declarations = `${typeProperty} a owl:ObjectProperty, owl:DatatypeProperty .`;
      const sub = `:p a owl:${role}; rdfs:subPropertyOf ${typeProperty} .`;
      // An already known object superproperty first gives :p that role.
      // A later declaration instead leaves the original data role shared.
      for (const [body, kind] of [
        [
          sub + " " + declarations,
          role === "DatatypeProperty"
            ? K.SUB_DATA_PROPERTY_AXIOM
            : K.SUB_OBJECT_PROPERTY_AXIOM,
        ],
        [declarations + " " + sub, K.SUB_OBJECT_PROPERTY_AXIOM],
      ]) {
        const ontology = await loadJavaType(body);
        expect(ontology.getAxiomsByType(kind).size).toBe(1);
      }
    },
  );

  it.each(["ReflexiveProperty", "IrreflexiveProperty", "AsymmetricProperty"])(
    "keeps owl:%s distinct from an object declaration in a Java annotation range",
    async (characteristic) => {
      for (const loadAnnotationAxioms of [true, false]) {
        const ontology = await loadJavaType(
          `${typeProperty} a owl:${characteristic}; rdfs:subPropertyOf rdfs:label; rdfs:range xsd:string .`,
          { loadAnnotationAxioms },
        );
        expect(
          ontology.getAxiomsByType(K.ANNOTATION_PROPERTY_RANGE_AXIOM).size,
        ).toBe(Number(loadAnnotationAxioms));
        expect(
          ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM).size,
        ).toBe(0);
        expect(ontology.getAxiomsByType(K.DECLARATION_AXIOM).size).toBe(0);
      }
    },
  );
  it.each([true, false])(
    "keeps an axiom-owned resource type out of independent assertions in either order (%s)",
    async (loadAnnotationAxioms) => {
      const base = ":x a :C .";
      const ax = `:ax a owl:Axiom, xsd:string; owl:annotatedSource :x; owl:annotatedProperty ${typeProperty}; owl:annotatedTarget :C .`;
      for (const body of [base + " " + ax, ax + " " + base]) {
        const ontology = await loadJavaType(declaredType + " " + body, {
          loadAnnotationAxioms,
        });
        const assertions = [
          ...ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM),
        ];
        expect(assertions).toHaveLength(1);
        expect(assertions[0].individual.iri.value).toBe("urn:consumer:x");
        expect(
          assertions[0].annotations.map((a) => a.value.value).sort(),
        ).toEqual([
          "http://www.w3.org/2001/XMLSchema#string",
          "http://www.w3.org/2002/07/owl#Axiom",
        ]);
      }
    },
  );

  it.each([
    "owl:DeprecatedClass",
    "owl:DeprecatedProperty",
    "owl:Nothing",
    "owl:Thing",
    "<http://www.w3.org/1999/02/22-rdf-syntax-ns#List>",
  ])(
    "separates structural, deprecated and independent reifier types for %s",
    async (marker) => {
      for (const declared of [true, false])
        for (const loadAnnotationAxioms of [true, false]) {
          const ontology = await loadJavaType(
            `${declared ? declaredType : ""}
        :C a owl:Class; rdfs:subClassOf :E .
        _:ax a owl:Axiom, ${marker}; owl:annotatedSource :C; owl:annotatedProperty rdfs:subClassOf; owl:annotatedTarget :E .`,
            { loadAnnotationAxioms },
          );
          const [axiom] = ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM);
          expect(axiom.annotations).toHaveLength(
            declared ? (marker === "owl:Nothing" ? 2 : 1) : 0,
          );
          expect(ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM).size).toBe(
            Number(
              marker === "owl:Thing" || (!declared && marker === "owl:Nothing"),
            ),
          );
          const annotations = [
            ...ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
          ];
          expect(annotations).toHaveLength(
            Number(loadAnnotationAxioms && marker.startsWith("owl:Deprecated")),
          );
          if (annotations.length)
            expect(annotations[0]).toMatchObject({
              property: {
                iri: { value: "http://www.w3.org/2002/07/owl#deprecated" },
              },
              subject: { value: "_:genid-nodeid-_:ax" },
              value: { lexicalForm: "true" },
            });
        }
    },
  );

  it.each([
    "ObjectProperty",
    "TransitiveProperty",
    "ReflexiveProperty",
    "IrreflexiveProperty",
    "AsymmetricProperty",
  ])("retains Java object evidence from owl:%s", async (role) => {
    for (const loadAnnotationAxioms of [true, false]) {
      const declaration = `${typeProperty} a owl:${role} .`;
      const range = await loadJavaType(
        `:T a owl:Class, rdfs:Datatype . ${declaration} ${typeProperty} rdfs:range xsd:string, :T .`,
        { loadAnnotationAxioms },
      );
      expect([
        ...range.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM),
      ]).toMatchObject([{ range: { iri: { value: "urn:consumer:T" } } }]);
      expect(range.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(1);
      const linked = await loadJavaType(
        `:p a owl:OntologyProperty . ${declaration} :p rdfs:subPropertyOf ${typeProperty} . ${typeProperty} rdfs:range :C .`,
        { loadAnnotationAxioms },
      );
      expect(linked.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM).size).toBe(
        1,
      );
      expect(linked.getAxiomsByType(K.SUB_OBJECT_PROPERTY_AXIOM).size).toBe(1);
    }
  });

  it.each([true, false])(
    "replays qualifying repeated statements in source order (%s)",
    async (loadAnnotationAxioms) => {
      const on = `_:r a owl:Restriction; owl:onProperty ${typeProperty} .`;
      const some = "_:r owl:someValuesFrom xsd:string .";
      const link = `:p rdfs:subPropertyOf ${typeProperty} .`;
      const declaration = ":p a owl:OntologyProperty .";
      for (const [statements, data] of [
        [[declaration, on, some, link], true],
        [[declaration, on, some, link, some], true],
        [[declaration, some, on, some, link, some], true],
        [[declaration, link, on, some], false],
        [[link, declaration, link, on, some], false],
        [[link, declaration, on, some], true],
      ]) {
        const ontology = await loadJavaType(
          statements.join(" ") + ' :x a "val" .',
          { loadAnnotationAxioms },
        );
        expect(
          ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
        ).toBe(Number(data));
        expect(
          ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM).size,
        ).toBe(Number(!data && loadAnnotationAxioms));
        expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(
          1,
        );
      }
    },
  );

  it.each([true, false])(
    "replays loaded import signatures independently of header choice (%s)",
    async (loadAnnotationAxioms) => {
      const imp = ":root owl:imports :types .";
      const link = `${typeProperty} rdfs:subPropertyOf :p .`;
      const some = `_:r a owl:Restriction; owl:onProperty ${typeProperty}; owl:someValuesFrom :T .`;
      const typed = ":T a rdfs:Datatype . :p a owl:AnnotationProperty .";
      const signature = ':p a owl:DatatypeProperty . :i :p "v"^^:T .';
      for (const [header, importBody, statements, data] of [
        [true, typed, [imp, link, some], false],
        [true, typed, [link, imp, some], true],
        [true, typed, [":secondary owl:imports :types .", some], true],
        [false, typed, [":secondary owl:imports :types .", some], true],
        [true, signature, [imp, some], true],
        [true, signature, [some, imp], false],
        [
          true,
          `${typeProperty} a owl:DatatypeProperty .`,
          [imp, `rdfs:label rdfs:subPropertyOf ${typeProperty} .`],
          true,
        ],
      ]) {
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId: "java-owlapi-5.5.1",
          documentLoader: {
            load: (iri) =>
              source(":types a owl:Ontology . " + importBody, iri.value),
          },
        });
        const ontology = await manager.loadOntologyFromOntologyDocument(
          source(
            (header ? ":root a owl:Ontology . " : "") +
              statements.join(" ") +
              ' :x a "val" .',
          ),
          { loadAnnotationAxioms },
        );
        expect(
          ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
        ).toBe(Number(data));
        expect(
          ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM).size,
        ).toBe(Number(!data && loadAnnotationAxioms));
      }
    },
  );

  it("uses an anonymous Java data range as evidence for a literal type", async () => {
    const ontology = await loadJavaType(`
      <${typeIri}> a <${propertyIri}>; rdfs:range [ a rdfs:Datatype; owl:oneOf ("abc" "catalog") ] .
      :Volume a "catalog" .
    `);
    expect([
      ...ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM),
    ]).toMatchObject([{ range: { kind: K.DATA_ONE_OF } }]);
    expect([
      ...ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM),
    ]).toMatchObject([{ value: { lexicalForm: "catalog" } }]);
  });

  it.each(["xsd:string, :Another", ":Another, xsd:string"])(
    "shares Java range evidence across %s",
    async (ranges) => {
      const ontology = await loadJavaType(
        `<${typeIri}> a owl:DatatypeProperty; rdfs:range ${ranges} . :Volume a "catalog" .`,
      );
      expect(
        [...ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM)]
          .map((a) => a.range.iri.value)
          .sort(),
      ).toEqual([
        "http://www.w3.org/2001/XMLSchema#string",
        "urn:consumer:Another",
      ]);
      expect(
        ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM),
      ).toHaveProperty("size", 0);
    },
  );

  it.each(["owl:Class, rdfs:Datatype", "rdfs:Datatype, owl:Class"])(
    "keeps the Java class role of a punned range (%s)",
    async (types) => {
      const ontology = await loadJavaType(
        `:T a ${types} . <${typeIri}> rdfs:range :T . :Volume a "catalog" .`,
      );
      expect([
        ...ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM),
      ]).toMatchObject([{ range: { iri: { value: "urn:consumer:T" } } }]);
      expect(
        ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
      ).toHaveProperty("size", 1);
    },
  );

  it.each([
    [
      "",
      "a owl:Restriction; owl:someValuesFrom xsd:string; owl:onProperty <" +
        typeIri +
        ">",
      "",
      false,
    ],
    [
      "",
      "owl:onProperty <" + typeIri + ">; owl:someValuesFrom xsd:string",
      "",
      true,
    ],
    [
      "",
      "a owl:Restriction; owl:onProperty <" +
        typeIri +
        ">; owl:someValuesFrom :T",
      ":T a rdfs:Datatype .",
      false,
    ],
    [
      ":T a rdfs:Datatype .",
      "a owl:Restriction; owl:onProperty <" +
        typeIri +
        ">; owl:someValuesFrom :T",
      "",
      true,
    ],
  ])(
    "uses the Java data evidence present at the existential statement (%#)",
    async (before, restriction, after, data) => {
      const ontology = await loadJavaType(`
      ${before} :Room a owl:Class; rdfs:subClassOf [ ${restriction} ] . ${after}
      :Volume a "catalog" .
    `);
      expect([...ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM)]).toMatchObject([
        { superClass: { kind: K.DATA_SOME_VALUES_FROM } },
      ]);
      expect(
        ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM),
      ).toHaveProperty("size", Number(data));
      expect(
        ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
      ).toHaveProperty("size", Number(!data));
    },
  );

  it.each([
    "owl:ObjectProperty, owl:AnnotationProperty",
    "owl:AnnotationProperty",
  ])(
    "keeps class assertions separate from the Java axiom marker with %s",
    async (types) => {
      const ontology = await loadJavaType(`
      <${typeIri}> a ${types} . :C a owl:Class .
      :x a :C, owl:AllDifferent; owl:distinctMembers (:Ann :Jo) .
    `);
      expect([
        ...ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM),
      ]).toMatchObject([
        {
          classExpression: { iri: { value: "urn:consumer:C" } },
          individual: { iri: { value: "urn:consumer:x" } },
        },
      ]);
      const [axiom] = ontology.getAxiomsByType(K.DIFFERENT_INDIVIDUALS_AXIOM);
      expect(axiom.annotations).toMatchObject([
        { value: { value: "http://www.w3.org/2002/07/owl#AllDifferent" } },
      ]);
    },
  );

  it("attaches a Java literal type only to its owning axiom on an ontology node", async () => {
    const ontology = await loadJavaType(`<${typeIri}> a owl:AnnotationProperty .
      :root a owl:AllDifferent, "catalog"; owl:distinctMembers (:Ann :Jo) .`);
    expect(ontology.getAnnotations()).toHaveProperty("size", 0);
    const [axiom] = ontology.getAxiomsByType(K.DIFFERENT_INDIVIDUALS_AXIOM);
    expect(
      axiom.annotations
        .map(({ value }) => value.lexicalForm ?? value.value)
        .sort(),
    ).toEqual(["catalog", "http://www.w3.org/2002/07/owl#AllDifferent"]);
  });

  it.each([true, false])(
    "keeps the Java structural annotation marker out of an ordinary header annotation (%s)",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `<${typeIri}> a owl:ObjectProperty, owl:AnnotationProperty .
      :root rdfs:label "Title" . _:r a owl:Annotation; owl:annotatedSource :root;
        owl:annotatedProperty rdfs:label; owl:annotatedTarget "Title"; rdfs:comment "note" .`,
        { loadAnnotationAxioms },
      );
      expect([...ontology.getAnnotations()]).toMatchObject([
        {
          value: { lexicalForm: "Title" },
          annotations: [{ value: { lexicalForm: "note" } }],
        },
      ]);
    },
  );

  it.each([true, false])(
    "retains Java axiom-owned type and comment with annotation axioms enabled: %s",
    async (loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `
      <${typeIri}> a owl:AnnotationProperty . :C a owl:Class; rdfs:subClassOf :D . :D a owl:Class .
      _:ax a owl:Axiom; owl:annotatedSource :C; owl:annotatedProperty rdfs:subClassOf;
        owl:annotatedTarget :D; rdfs:comment "note" .
    `,
        { loadAnnotationAxioms },
      );
      const [axiom] = ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM);
      expect(
        axiom.annotations
          .map(({ value }) => value.lexicalForm ?? value.value)
          .sort(),
      ).toEqual(["http://www.w3.org/2002/07/owl#Axiom", "note"]);
    },
  );

  it("uses the Java data assertion role without losing the transitive object axiom", async () => {
    const ontology = await loadJavaType(
      `<${typeIri}> a owl:DatatypeProperty, owl:TransitiveProperty . :Volume a "catalog" .`,
    );
    const [assertion] = ontology.getAxiomsByType(
      K.DATA_PROPERTY_ASSERTION_AXIOM,
    );
    expect(assertion).toMatchObject({
      property: { iri: { value: typeIri } },
      subject: { iri: { value: "urn:consumer:Volume" } },
      value: { lexicalForm: "catalog" },
    });
    expect(
      ontology.getAxiomsByType(K.TRANSITIVE_OBJECT_PROPERTY_AXIOM),
    ).toHaveProperty("size", 1);
  });

  it.each([
    ["xsd:string", "", "http://www.w3.org/2001/XMLSchema#string"],
    [
      "xsd:string",
      `<${typeIri}> a rdfs:Property .`,
      "http://www.w3.org/2001/XMLSchema#string",
    ],
    ["owl:real", "", "http://www.w3.org/2002/07/owl#real"],
    [
      "<http://www.w3.org/1999/02/22-rdf-syntax-ns#PlainLiteral>",
      "",
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#PlainLiteral",
    ],
    [":Local", ":Local a rdfs:Datatype .", "urn:consumer:Local"],
  ])(
    "uses the exact Java datatype range %s with declarations %s",
    async (range, declarations, iri) => {
      const ontology = await loadJavaType(
        `${declarations} <${typeIri}> rdfs:range ${range} . :Volume a "catalog" .`,
      );
      expect([
        ...ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM),
      ]).toMatchObject([
        {
          property: { iri: { value: typeIri } },
          range: { iri: { value: iri } },
        },
      ]);
      expect([
        ...ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM),
      ]).toMatchObject([
        {
          property: { iri: { value: typeIri } },
          value: { lexicalForm: "catalog" },
        },
      ]);
      if (declarations.includes("rdfs:Property")) {
        expect([
          ...ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM),
        ]).toMatchObject([
          {
            classExpression: {
              iri: { value: "http://www.w3.org/2000/01/rdf-schema#Property" },
            },
          },
        ]);
      }
    },
  );

  it.each(["catalogCode", "gMonthDay"])(
    "keeps an unrecognized XML Schema name as a Java object range (%s)",
    async (local) => {
      const ontology = await loadJavaType(
        `<${typeIri}> rdfs:range xsd:${local} . :Volume a "catalog" .`,
      );
      expect([
        ...ontology.getAxiomsByType(K.OBJECT_PROPERTY_RANGE_AXIOM),
      ]).toMatchObject([
        {
          property: { iri: { value: typeIri } },
          range: {
            iri: { value: "http://www.w3.org/2001/XMLSchema#" + local },
          },
        },
      ]);
      expect(
        ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM),
      ).toHaveProperty("size", 0);
      expect(
        ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
      ).toHaveProperty("size", 1);
    },
  );

  it.each([
    [
      "someValuesFrom xsd:string",
      K.DATA_SOME_VALUES_FROM,
      K.DATA_PROPERTY_ASSERTION_AXIOM,
    ],
    ['hasValue "label"', K.DATA_HAS_VALUE, K.ANNOTATION_ASSERTION_AXIOM],
  ])(
    "separates Java literal type evidence from restriction owl:%s",
    async (restriction, expression, assertion) => {
      const ontology = await loadJavaType(`
      :Room a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty <${typeIri}>; owl:${restriction} ] .
      :Volume a "catalog" .
    `);
      const [subclass] = ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM);
      expect(subclass.superClass.kind).toBe(expression);
      expect(ontology.getAxiomsByType(assertion)).toHaveProperty("size", 1);
    },
  );

  it.each([
    [
      "AllDifferent",
      "owl:distinctMembers (:Ann :Jo)",
      K.DIFFERENT_INDIVIDUALS_AXIOM,
      true,
    ],
    [
      "AllDifferent",
      "owl:distinctMembers (:Ann :Jo)",
      K.DIFFERENT_INDIVIDUALS_AXIOM,
      false,
    ],
    [
      "AllDisjointClasses",
      "owl:members (:A :B)",
      K.DISJOINT_CLASSES_AXIOM,
      true,
    ],
  ])(
    "retains Java punned rdf:type annotations on %s using %s (%s, loadAnnotationAxioms=%s)",
    async (owner, members, axiomKind, loadAnnotationAxioms) => {
      const ontology = await loadJavaType(
        `
      <${typeIri}> a owl:DatatypeProperty, owl:ObjectProperty, owl:AnnotationProperty .
      :A a owl:Class . :B a owl:Class .
      [] a owl:${owner}, "catalog"; ${members} .
    `,
        { loadAnnotationAxioms },
      );
      const [axiom] = ontology.getAxiomsByType(axiomKind);
      expect(axiom.annotations).toHaveLength(2);
      for (const annotation of axiom.annotations)
        expect(annotation.property.iri.value).toBe(typeIri);
      expect(
        axiom.annotations.map(({ value }) => value.value ?? value.lexicalForm),
      ).toEqual(
        expect.arrayContaining([
          "catalog",
          `http://www.w3.org/2002/07/owl#${owner}`,
        ]),
      );
      expect(
        ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
      ).toHaveProperty("size", 0);
    },
  );

  const reification = (node, note) =>
    `${node} owl:annotatedProperty <${typeIri}>; owl:annotatedTarget "catalog"; rdfs:comment "${note}" .`;

  it.each([
    ["", K.ANNOTATION_PROPERTY_RANGE_AXIOM, K.ANNOTATION_ASSERTION_AXIOM],
    [
      "a owl:ObjectProperty;",
      K.OBJECT_PROPERTY_RANGE_AXIOM,
      K.ANNOTATION_ASSERTION_AXIOM,
    ],
    [
      "a owl:DatatypeProperty;",
      K.DATA_PROPERTY_RANGE_AXIOM,
      K.DATA_PROPERTY_ASSERTION_AXIOM,
    ],
  ])(
    "uses the Java subproperty annotation role for ranges, assertions and header reifiers (%s)",
    async (declaration, range, assertion) => {
      for (const loadAnnotationAxioms of [true, false]) {
        const ontology = await loadJavaType(
          `<${typeIri}> ${declaration} rdfs:subPropertyOf rdfs:label; rdfs:range xsd:string .
      :Volume a "catalog" . :root a "catalog" .
      _:node a owl:Annotation; owl:annotatedSource :root . ${reification("_:node", "owned")}`,
          { loadAnnotationAxioms },
        );
        expect(ontology.getAxiomsByType(range)).toHaveProperty(
          "size",
          Number(loadAnnotationAxioms),
        );
        expect(ontology.getAxiomsByType(assertion)).toHaveProperty(
          "size",
          Number(loadAnnotationAxioms),
        );
        expect(
          ontology.getAxiomsByType(K.SUB_ANNOTATION_PROPERTY_AXIOM),
        ).toHaveProperty("size", Number(loadAnnotationAxioms));
        if (!loadAnnotationAxioms)
          expect(ontology.getAxiomCount()).toBe(declaration ? 1 : 0);
        expect([...ontology.getAnnotations()]).toMatchObject([
          {
            value: { lexicalForm: "catalog" },
            annotations: [{ value: { lexicalForm: "owned" } }],
          },
        ]);
      }
    },
  );

  it.each([true, false])(
    "uses Java annotation evidence available at the subproperty statement (%s)",
    async (earlier) => {
      const first = ":label rdfs:subPropertyOf rdfs:label .";
      const second = `<${typeIri}> rdfs:subPropertyOf :label; rdfs:range xsd:string .`;
      const ontology = await loadJavaType(
        (earlier ? first + second : second + first) + ' :Volume a "catalog" .',
      );
      expect(
        ontology.getAxiomsByType(
          earlier
            ? K.ANNOTATION_ASSERTION_AXIOM
            : K.DATA_PROPERTY_ASSERTION_AXIOM,
        ),
      ).toHaveProperty("size", 1);
    },
  );

  it.each([
    ["turtle", false],
    ["turtle", true],
    ["trig", true],
  ])(
    "accounts for discarded Java header annotation payloads in %s (declared: %s)",
    async (format, declared) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const text = `${prefixes}
      :root a owl:Ontology, "catalog" . ${declared ? `<${typeIri}> a owl:AnnotationProperty .` : ""}
      :a a owl:Annotation . :z a owl:Annotation .
      :z owl:annotatedSource :root . :a owl:annotatedSource :root .
      ${reification(":a", "from a")} ${reification(":z", "from z")}
      ${format === "trig" ? ":g { :f a owl:Class . }" : ""}
    `;
      const ontology = await manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(text, { format }),
      );
      expect([...ontology.getAnnotations()]).toMatchObject([
        {
          value: { lexicalForm: "catalog" },
          annotations: declared ? [{ value: { lexicalForm: "from z" } }] : [],
        },
      ]);
      const unparsed = manager
        .getOntologyFormat(ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples();
      expect(unparsed.map((q) => q.predicate.value)).not.toContain(
        "http://www.w3.org/2000/01/rdf-schema#comment",
      );
    },
  );

  it("keeps an undeclared Java header type annotation without reified children", async () => {
    const ontology = await loadJavaType(`:root a "catalog" .
      _:node a owl:Annotation; owl:annotatedSource :root .
      ${reification("_:node", "unowned note")}`);
    expect([...ontology.getAnnotations()]).toMatchObject([
      {
        property: { iri: { value: typeIri } },
        value: { lexicalForm: "catalog" },
        annotations: [],
      },
    ]);
  });

  it.each([
    [":z", ":a", "from z"],
    [":a", ":z", "from a"],
  ])(
    "selects the Java reifier from the first annotatedSource %s",
    async (first, second, note) => {
      const ontology = await loadJavaType(`
      <${typeIri}> a owl:AnnotationProperty . :root a "catalog" .
      :a a owl:Annotation . :z a owl:Annotation .
      ${first} owl:annotatedSource :root . ${second} owl:annotatedSource :root .
      ${reification(second, second === ":a" ? "from a" : "from z")}
      ${reification(first, note)}
    `);
      expect([...ontology.getAnnotations()]).toMatchObject([
        {
          property: { iri: { value: typeIri } },
          value: { lexicalForm: "catalog" },
          annotations: [
            {
              property: {
                iri: { value: "http://www.w3.org/2000/01/rdf-schema#comment" },
              },
              value: { lexicalForm: note },
            },
          ],
        },
      ]);
    },
  );

  it.each(["", `<${typeIri}> rdfs:range xsd:string .`])(
    "refuses a textual RDF type before publishing the normative ontology (%j)",
    async (range) => {
      const manager = OWLManager.createOWLOntologyManager();
      await expect(
        manager.loadOntologyFromOntologyDocument(
          source(`${range} ${literalType}`),
          {
            parsingMode: "compatible",
          },
        ),
      ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
      const id = manager
        .getOWLDataFactory()
        .getOWLOntologyID(IRI.create("urn:consumer:root"));
      expect(manager.getOntology(id)).toBeUndefined();
    },
  );

  it("keeps a textual RDF type as a Java annotation", async () => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(literalType),
    );
    expect(ontology.getClassesInSignature()).toHaveProperty("size", 0);
    const [annotation] = ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM);
    expect(annotation).toMatchObject({
      subject: { value: "urn:consumer:Volume" },
      property: {
        iri: { value: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type" },
      },
      value: { lexicalForm: classIri },
    });
  });

  it("keeps a Java textual RDF type on the selected ontology header", async () => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(':root a owl:Ontology, "catalog" .'),
    );

    expect([...ontology.getAnnotations()]).toMatchObject([
      {
        property: { iri: { value: typeIri } },
        value: { lexicalForm: "catalog" },
      },
    ]);
    expect(
      ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
    ).toHaveProperty("size", 0);
  });

  it("keeps nested annotations on a Java header literal with annotation axioms disabled", async () => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(`:root a owl:Ontology, "catalog" . <${typeIri}> a owl:AnnotationProperty .
        [] a owl:Annotation; owl:annotatedSource :root;
          owl:annotatedProperty <${typeIri}>; owl:annotatedTarget "catalog";
          rdfs:comment "reviewed" .`),
      { loadAnnotationAxioms: false },
    );
    expect([...ontology.getAnnotations()]).toMatchObject([
      {
        property: { iri: { value: typeIri } },
        value: { lexicalForm: "catalog" },
        annotations: [
          {
            property: {
              iri: { value: "http://www.w3.org/2000/01/rdf-schema#comment" },
            },
            value: { lexicalForm: "reviewed" },
          },
        ],
      },
    ]);
  });

  it.each([
    [
      "annotation, data and object declarations",
      `<${typeIri}> a owl:AnnotationProperty, owl:DatatypeProperty, owl:ObjectProperty .`,
    ],
    [
      "an unrelated subproperty",
      `:Label a owl:DatatypeProperty . <${typeIri}> rdfs:subPropertyOf :Label .`,
    ],
    [
      "an unrelated restriction",
      `:Room a owl:Class; rdfs:subClassOf [a owl:Restriction; owl:onProperty <${typeIri}>; owl:hasValue "reference label"] .`,
    ],
  ])(
    "keeps the Java textual RDF type as an annotation with %s",
    async (_label, statements) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(`:root a owl:Ontology . ${statements} :Volume a "catalog" .`),
      );
      expect(
        ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM),
      ).toHaveProperty("size", 0);
      expect([
        ...ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
      ]).toMatchObject([
        {
          subject: { value: "urn:consumer:Volume" },
          property: { iri: { value: typeIri } },
          value: { lexicalForm: "catalog" },
        },
      ]);
    },
  );

  it("assigns an independent anonymous RDF scope on the first load in each worker", async () => {
    const entry = new URL("../index.js", import.meta.url).href;
    const script = `
      import { parentPort } from "node:worker_threads";
      import { OWLManager, StringDocumentSource } from ${JSON.stringify(entry)};
      const ontology = await OWLManager.createOWLOntologyManager()
        .loadOntologyFromOntologyDocument(new StringDocumentSource(
          '@prefix owl: <http://www.w3.org/2002/07/owl#> . <urn:Reader> a owl:Class . _:reader a <urn:Reader> .',
          { format: "turtle" },
        ));
      const [reader] = ontology.getReferencedAnonymousIndividuals();
      parentPort.postMessage(reader.documentScope);
    `;
    const readScope = () =>
      new Promise((resolve, reject) => {
        const worker = new Worker(
          new URL(`data:text/javascript,${encodeURIComponent(script)}`),
          { execArgv: [] },
        );
        worker.once("message", resolve);
        worker.once("error", reject);
      });
    const [first, second] = await Promise.all([readScope(), readScope()]);
    expect(first).not.toBe(second);
  });

  it.each([
    ['"catalog", :ReadingRoom', true],
    [':ReadingRoom, "catalog"', true],
    ['"catalog", :ReadingRoom', false],
    [':ReadingRoom, "catalog"', false],
  ])(
    "preserves the Java header types %s with annotation axioms enabled: %s",
    async (types, loadAnnotationAxioms) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(`:root a owl:Ontology, ${types} .
          :ReadingRoom a owl:Class . :Ann a :ReadingRoom .`),
        { loadAnnotationAxioms },
      );
      const factory = manager.getOWLDataFactory();
      const readingRoom = factory.getOWLClass(
        IRI.create("urn:consumer:ReadingRoom"),
      );
      for (const individual of ["root", "Ann"]) {
        expect(
          ontology.containsAxiom(
            factory.getOWLClassAssertionAxiom(
              readingRoom,
              factory.getOWLNamedIndividual(
                IRI.create(`urn:consumer:${individual}`),
              ),
            ),
          ),
        ).toBe(true);
      }
      expect([...ontology.getAnnotations()]).toMatchObject([
        {
          property: { iri: { value: typeIri } },
          value: { lexicalForm: "catalog" },
        },
      ]);
    },
  );

  it("keeps a Java textual RDF type as a declared data assertion with annotations disabled", async () => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(
        `:root a owl:Ontology . <${typeIri}> a owl:DatatypeProperty . :Volume a "catalog" .`,
      ),
      { loadAnnotationAxioms: false },
    );

    expect([
      ...ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM),
    ]).toMatchObject([
      {
        subject: { iri: { value: "urn:consumer:Volume" } },
        property: { iri: { value: typeIri } },
        value: { lexicalForm: "catalog" },
      },
    ]);
    expect(
      ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
    ).toHaveProperty("size", 0);
  });

  it("keeps a Java textual RDF type on an AllDifferent node in unparsed metadata", async () => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(`:root a owl:Ontology .
        [] a owl:AllDifferent, "catalog"; owl:distinctMembers (:Ann :Jo) .`),
    );

    expect(
      ontology.getAxiomsByType(K.DIFFERENT_INDIVIDUALS_AXIOM),
    ).toHaveProperty("size", 1);
    expect(
      ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
    ).toHaveProperty("size", 0);
    const unparsed = manager
      .getOntologyFormat(ontology)
      .getOntologyLoaderMetaData()
      .getUnparsedTriples();
    expect(unparsed).toEqual([
      expect.objectContaining({
        subject: expect.objectContaining({ termType: "BlankNode" }),
        predicate: expect.objectContaining({ value: typeIri }),
        object: expect.objectContaining({
          termType: "Literal",
          value: "catalog",
        }),
      }),
    ]);
  });

  it.each([
    [
      "declared data and object roles",
      `<${typeIri}> a owl:DatatypeProperty, owl:ObjectProperty .`,
      ':Volume a "catalog" .',
      { iri: { value: "urn:consumer:Volume" } },
    ],
    [
      "generic RDF property with a datatype range",
      `<${typeIri}> a <${propertyIri}>;
        rdfs:range xsd:string .`,
      ':Volume a "catalog" .',
      { iri: { value: "urn:consumer:Volume" } },
    ],
    [
      "data role on an AllDifferent node",
      `<${typeIri}> a owl:DatatypeProperty .`,
      '[] a owl:AllDifferent, "catalog"; owl:distinctMembers (:Ann :Jo) .',
      { kind: K.ANONYMOUS_INDIVIDUAL },
    ],
  ])(
    "uses the effective Java RDF type data role with %s",
    async (_label, role, statements, subject) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(`:root a owl:Ontology . ${role} ${statements}`),
        { loadAnnotationAxioms: false },
      );
      expect([
        ...ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM),
      ]).toMatchObject([
        {
          subject,
          property: { iri: { value: typeIri } },
          value: { lexicalForm: "catalog" },
        },
      ]);
      expect(
        ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
      ).toHaveProperty("size", 0);
    },
  );

  it("keeps a non-data Java RDF type unparsed on a selected header that is also an axiom node", async () => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(
        ':root a owl:Ontology, owl:AllDifferent, "catalog"; owl:distinctMembers (:Ann :Jo) .',
      ),
    );
    expect(ontology.getAnnotations()).toHaveProperty("size", 0);
    expect(
      ontology.getAxiomsByType(K.DIFFERENT_INDIVIDUALS_AXIOM),
    ).toHaveProperty("size", 1);
    const unparsed = manager
      .getOntologyFormat(ontology)
      .getOntologyLoaderMetaData()
      .getUnparsedTriples();
    expect(unparsed).toContainEqual(
      expect.objectContaining({
        subject: expect.objectContaining({ value: "urn:consumer:root" }),
        predicate: expect.objectContaining({ value: typeIri }),
        object: expect.objectContaining({
          termType: "Literal",
          value: "catalog",
        }),
      }),
    );
  });

  it.each(["normative-v1", "java-owlapi-5.5.1"])(
    "%s keeps anonymous RDF/XML readers in separate snapshots at one retrieval URL",
    async (behaviorProfileId) => {
      const documentIRI = "https://library.example/retrieval/catalog.rdf";
      const ontologies = [];
      for (const edition of ["spring", "autumn"]) {
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId,
        });
        const document = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
          xmlns:owl="http://www.w3.org/2002/07/owl#" xmlns:ex="urn:consumer:"
          xml:base="https://library.example/catalog/${edition}/">
          <owl:Ontology rdf:about=""/>
          <owl:Class rdf:about="urn:consumer:Reader"/>
          <ex:Reader rdf:nodeID="reader"/>
          <ex:Reader/>
        </rdf:RDF>`;
        const ontology = await manager.loadOntologyFromOntologyDocument(
          new StringDocumentSource(document, { documentIRI, format: "rdfxml" }),
        );
        expect(ontology.getOntologyID().ontologyIRI.value).toBe(
          `https://library.example/catalog/${edition}/`,
        );
        expect(ontology.getReferencedAnonymousIndividuals()).toHaveProperty(
          "size",
          2,
        );
        ontologies.push(ontology);
      }

      const merged = new OWLOntologyMerger({
        ontologies: () => new Set(ontologies),
      }).createMergedOntology(
        OWLManager.createOWLOntologyManager({ behaviorProfileId }),
      );
      expect(merged.getReferencedAnonymousIndividuals()).toHaveProperty(
        "size",
        4,
      );
      expect(merged.getAxiomsByType(K.CLASS_ASSERTION_AXIOM)).toHaveProperty(
        "size",
        4,
      );
    },
  );

  it.each(["normative-v1", "java-owlapi-5.5.1"])(
    "%s keeps anonymous RDF/XML readers in separate documents that share a base",
    async (behaviorProfileId) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      });
      const ontologies = [];
      for (const edition of ["spring", "autumn"]) {
        const document = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
          xmlns:owl="http://www.w3.org/2002/07/owl#" xmlns:ex="urn:consumer:"
          xml:base="https://library.example/catalog/">
          <owl:Ontology rdf:about="${edition}"/>
          <owl:Class rdf:about="urn:consumer:Reader"/>
          <ex:Reader rdf:nodeID="reader"/>
          <ex:Reader/>
        </rdf:RDF>`;
        const ontology = await manager.loadOntologyFromOntologyDocument(
          new StringDocumentSource(document, {
            documentIRI: `https://library.example/retrieval/${edition}.rdf`,
            format: "rdfxml",
          }),
        );
        expect(ontology.getReferencedAnonymousIndividuals()).toHaveProperty(
          "size",
          2,
        );
        ontologies.push(ontology);
      }

      const merged = new OWLOntologyMerger({
        ontologies: () => new Set(ontologies),
      }).createMergedOntology(
        OWLManager.createOWLOntologyManager({ behaviorProfileId }),
      );
      expect(merged.getReferencedAnonymousIndividuals()).toHaveProperty(
        "size",
        4,
      );
      expect(merged.getAxiomsByType(K.CLASS_ASSERTION_AXIOM)).toHaveProperty(
        "size",
        4,
      );
    },
  );

  it.each(["normative-v1", "java-owlapi-5.5.1"])(
    "%s retains separate RDF/XML people across orders and input types",
    async (behaviorProfileId) => {
      const authored = '<ex:Reader rdf:nodeID="b2"/>';
      const anonymous = "<ex:Reader/>";
      const repeated = '<ex:Editor rdf:nodeID="b2"/>';
      for (const readers of [authored + anonymous, anonymous + authored]) {
        const document = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
          xmlns:owl="http://www.w3.org/2002/07/owl#" xmlns:ex="urn:consumer:">
          <owl:Class rdf:about="urn:consumer:Reader"/>
          <owl:Class rdf:about="urn:consumer:Editor"/>
          ${readers}${repeated}</rdf:RDF>`;
        const bytes = new TextEncoder().encode(document);
        const options = { format: "rdfxml" };
        for (const input of [
          new StringDocumentSource(document, options),
          new StreamDocumentSource(
            () => [bytes.subarray(0, 113), bytes.subarray(113)],
            options,
          ),
        ]) {
          const manager = OWLManager.createOWLOntologyManager({
            behaviorProfileId,
          });
          const ontology =
            await manager.loadOntologyFromOntologyDocument(input);
          expect(ontology.getReferencedAnonymousIndividuals()).toHaveProperty(
            "size",
            2,
          );
          expect(
            ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM),
          ).toHaveProperty("size", 3);
          for (const format of [
            OWLDocumentFormats.RDF_XML,
            OWLDocumentFormats.TURTLE,
          ]) {
            const target = new StringDocumentTarget();
            await manager.saveOntology(ontology, format, target);
            const reloaded = await OWLManager.createOWLOntologyManager({
              behaviorProfileId,
            }).loadOntologyFromOntologyDocument(
              new StringDocumentSource(target.toString(), { format }),
            );
            expect(reloaded.getReferencedAnonymousIndividuals()).toHaveProperty(
              "size",
              2,
            );
            expect(
              reloaded.getAxiomsByType(K.CLASS_ASSERTION_AXIOM),
            ).toHaveProperty("size", 3);
          }
        }
      }
    },
  );

  it.each([
    [":Subject a owl:Class", "rdfs:subClassOf", K.SUBCLASS_OF_AXIOM],
    [":Subject a owl:Class", "owl:equivalentClass", K.EQUIVALENT_CLASSES_AXIOM],
    [
      "_:subject a owl:Class; owl:complementOf :B",
      "owl:equivalentClass",
      K.EQUIVALENT_CLASSES_AXIOM,
      "_:subject",
    ],
    [
      ":Subject a owl:ObjectProperty",
      "rdfs:domain",
      K.OBJECT_PROPERTY_DOMAIN_AXIOM,
    ],
    [
      ":Subject a owl:ObjectProperty",
      "rdfs:range",
      K.OBJECT_PROPERTY_RANGE_AXIOM,
    ],
  ])(
    "recovers a repeated anonymous class expression annotated through %s %s",
    async (declaration, predicate, kind, subject = ":Subject") => {
      const expression =
        "[a owl:Class; owl:intersectionOf (:A [a owl:Class; owl:complementOf :B])]";
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(`
      :root a owl:Ontology .
      :A a owl:Class . :B a owl:Class . :note a owl:AnnotationProperty .
      ${declaration}; ${predicate} ${expression} .
      [] a owl:Axiom; owl:annotatedSource ${subject}; owl:annotatedProperty ${predicate};
        owl:annotatedTarget ${expression}; :note "origin" .
    `),
        { parsingMode: "compatible" },
      );
      const axioms = [...ontology.getAxioms()].filter(
        (axiom) => axiom.kind === kind,
      );
      expect(axioms).toHaveLength(1);
      expect(
        axioms[0].annotations.map(({ value }) => value.lexicalForm),
      ).toEqual(["origin"]);
    },
  );

  for (const loadAnnotationAxioms of [true, false])
    it.each([
      ["literal type", 'a "http://www.w3.org/1999/02/22-rdf-syntax-ns#List"'],
      ["second type", "a rdf:List, :Other"],
      ["comment", 'a rdf:List; rdfs:comment "independent"'],
    ])(
      "rejects a copied cell with %s (annotations " +
        loadAnnotationAxioms +
        ")",
      async (kind, extra) => {
        const manager = OWLManager.createOWLOntologyManager(javaOptions);
        const ontology = await manager.loadOntologyFromOntologyDocument(
          source(`
      @prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
      :S owl:equivalentClass [a owl:Class; owl:intersectionOf (:A :B)] .
      [] a owl:Axiom; owl:annotatedSource :S; owl:annotatedProperty owl:equivalentClass;
        owl:annotatedTarget [a owl:Class; owl:intersectionOf [rdf:first :A; rdf:rest (:B); ${extra}]];
        rdfs:label "unclaimed" .`),
          { parsingMode: "compatible", loadAnnotationAxioms },
        );
        const equivalents = [
          ...ontology.getAxiomsByType(K.EQUIVALENT_CLASSES_AXIOM),
        ];
        expect(equivalents).toHaveLength(1);
        expect(equivalents[0].annotations).toEqual([]);
        expect(pendingOf(manager, ontology)).toContainEqual(
          expect.objectContaining({
            predicate: namedTerm(owlNS + "annotatedTarget"),
          }),
        );
        if (kind === "comment")
          expect(
            [...ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM)].map(
              (a) => a.value.lexicalForm,
            ),
          ).toEqual(loadAnnotationAxioms ? ["independent"] : []);
      },
    );
  const copiedClass = (subject, expression) =>
    source(`
        :root a owl:Ontology .
        :A a owl:Class . :B a owl:Class . :note a owl:AnnotationProperty .
        ${subject} a owl:Class; owl:equivalentClass ${expression} .
        [] a owl:Axiom; owl:annotatedSource ${subject};
          owl:annotatedProperty owl:equivalentClass;
          owl:annotatedTarget ${expression}; :note "origin" .
      `);
  const thingCopy = () =>
    copiedClass("owl:Thing", "[a owl:Class; owl:intersectionOf ()]");

  // JS normalizes the empty intersection to Thing. The released parser
  // rejects the empty operands before it can construct this equivalence.
  it.each([true, false])(
    "admits the copied Thing singleton with its label (annotations %s)",
    async (loadAnnotationAxioms) => {
      const manager = OWLManager.createOWLOntologyManager(javaOptions);
      const ontology = await manager.loadOntologyFromOntologyDocument(
        thingCopy(),
        { parsingMode: "compatible", loadAnnotationAxioms, maxAxioms: 5 },
      );
      expect(ontology.getAxiomCount()).toBe(5);
      expect(ontology.getAxiomsByType(K.DECLARATION_AXIOM).size).toBe(4);
      const [axiom] = ontology.getAxiomsByType(K.EQUIVALENT_CLASSES_AXIOM);
      expect(axiom.toStructuralTuple()).toEqual([
        "OWLEquivalentClassesAxiom",
        [["OWLClass", ["IRI", owlNS + "Thing"]]],
        [
          [
            "OWLAnnotation",
            ["OWLAnnotationProperty", ["IRI", "urn:consumer:note"]],
            [
              "OWLLiteral",
              "origin",
              "",
              [
                "OWLDatatype",
                ["IRI", "http://www.w3.org/2001/XMLSchema#string"],
              ],
            ],
            [],
          ],
        ],
      ]);
      expect(pendingOf(manager, ontology)).toEqual([]);
      for (const format of [
        OWLDocumentFormats.TURTLE,
        OWLDocumentFormats.RDF_XML,
      ]) {
        const target = new StringDocumentTarget();
        await manager.saveOntology(ontology, format, target);
        const reader = OWLManager.createOWLOntologyManager(javaOptions);
        const restored = await reader.loadOntologyFromOntologyDocument(
          new StringDocumentSource(target.toString(), { format }),
          { loadAnnotationAxioms, parsingMode: "compatible" },
        );
        expect(restored.getAxiomCount()).toBe(5);
        expect(pendingOf(reader, restored)).toEqual([]);
        for (const member of ontology.getAxioms())
          expect(restored.containsAxiom(member)).toBe(true);
      }
    },
  );

  it("checks the copied Thing singleton quota and supplied factory minimum", async () => {
    const load = (options, dataFactory) =>
      OWLManager.createOWLOntologyManager({
        ...javaOptions,
        dataFactory,
      }).loadOntologyFromOntologyDocument(thingCopy(), {
        parsingMode: "compatible",
        ...options,
      });
    await expect(load({ maxAxioms: 4 })).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxAxioms",
      limit: 4,
    });
    class Supplied extends OWLDataFactory {}
    await expect(load({}, new Supplied(javaOptions))).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      predicate: owlNS + "equivalentClass",
      observed: 1,
    });
  });

  it.each([true, false])(
    "keeps the copied annotation unparsed for unrelated constructor triples (annotations %s)",
    async (loadAnnotationAxioms) => {
      const manager = OWLManager.createOWLOntologyManager(javaOptions);
      const ontology = await manager.loadOntologyFromOntologyDocument(
        copiedClass(
          ":A",
          "[a owl:Class; owl:complementOf :B; owl:someValuesFrom :A]",
        ),
        { parsingMode: "compatible", loadAnnotationAxioms },
      );
      expect(ontology.getAxiomCount()).toBe(4);
      const [axiom] = ontology.getAxiomsByType(K.EQUIVALENT_CLASSES_AXIOM);
      expect(axiom.toStructuralTuple()).toEqual([
        "OWLEquivalentClassesAxiom",
        [
          ["OWLClass", ["IRI", "urn:consumer:A"]],
          ["OWLObjectComplementOf", ["OWLClass", ["IRI", "urn:consumer:B"]]],
        ],
        [],
      ]);
      // The unmatched reifier retains its own target's ordinary edge. The
      // asserted complement was consumed and neither special slot is pending.
      const pending = pendingOf(manager, ontology);
      const reifier = pending[0].subject;
      const copy = pending[1].object;
      expect(reifier).toEqual({
        termType: "BlankNode",
        value: expect.stringMatching(/_g_2$/),
      });
      expect(copy).toEqual({
        termType: "BlankNode",
        value: reifier.value.replace(/_g_2$/, "_g_3"),
      });
      const edge = (subject, property, object) => ({
        subject,
        predicate: namedTerm(property),
        object,
      });
      expect(pending).toEqual([
        edge(reifier, owlNS + "annotatedSource", namedTerm("urn:consumer:A")),
        edge(reifier, owlNS + "annotatedTarget", copy),
        edge(
          reifier,
          owlNS + "annotatedProperty",
          namedTerm(owlNS + "equivalentClass"),
        ),
        edge(reifier, typeIri, namedTerm(owlNS + "Axiom")),
        edge(copy, owlNS + "complementOf", namedTerm("urn:consumer:B")),
        edge(reifier, "urn:consumer:note", {
          termType: "Literal",
          value: "origin",
          language: "",
          datatype: namedTerm("http://www.w3.org/2001/XMLSchema#string"),
        }),
      ]);
    },
  );

  it.each([
    ["java-owlapi-5.5.1", 0],
    ["normative-v1", 1],
  ])(
    "applies the %s inverse-property axiom annotation policy",
    async (behaviorProfileId, annotations) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(`
      :root a owl:Ontology .
      :p a owl:ObjectProperty; owl:inverseOf :q .
      :q a owl:ObjectProperty .
      :note a owl:AnnotationProperty .
      [] a owl:Axiom; owl:annotatedSource :p; owl:annotatedProperty owl:inverseOf;
        owl:annotatedTarget :q; :note "origin" .
    `),
        { parsingMode: "compatible" },
      );
      const axioms = [...ontology.getAxioms()].filter(
        ({ kind }) => kind === K.INVERSE_OBJECT_PROPERTIES_AXIOM,
      );
      expect(axioms).toHaveLength(1);
      expect(axioms[0].annotations).toHaveLength(annotations);
    },
  );

  it.each([
    [["a"], true],
    [["a", "b"], true],
    [["a"], false],
  ])(
    "reports a Java header collision with imports %j and annotation axioms enabled %s",
    async (imports, loadAnnotationAxioms) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          load: async (iri) =>
            new StringDocumentSource(`Ontology(<${iri.value}>)`, {
              documentIRI: iri.value,
              format: "functional",
            }),
        },
      });
      const importIRIs = imports.map((name) => `:${name}`).join(", ");
      await expect(
        manager.loadOntologyFromOntologyDocument(
          source(`:root a owl:Ontology; owl:imports ${importIRIs}; rdfs:isDefinedBy :root .
            :Member a owl:Class .`),
          { parsingMode: "compatible", loadAnnotationAxioms },
        ),
      ).rejects.toMatchObject({ code: "ONTOLOGY_STATE_INVALID" });
      const df = manager.getOWLDataFactory();
      const ontologyID = (name) =>
        df.getOWLOntologyID(IRI.create(`urn:consumer:${name}`));
      expect(manager.getOntology(ontologyID("root"))).toBeUndefined();
      for (const name of imports)
        expect(manager.getOntology(ontologyID(name))).toBeDefined();
    },
  );

  it("finishes Java header selection after loading imports without publishing the filtered ID", async () => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
      documentLoader: {
        load: async (iri) => source(":child a owl:Ontology .", iri.value),
      },
    });
    const rootID = manager
      .getOWLDataFactory()
      .getOWLOntologyID(IRI.create("urn:consumer:root"));
    const existing = manager.createOntology(rootID);
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(
        `:root a owl:Ontology; owl:imports :child; rdfs:isDefinedBy :root .
          :child rdfs:isDefinedBy :child .
          :Member a owl:Class .`,
        "urn:consumer:second-document",
      ),
      { parsingMode: "compatible" },
    );
    expect(ontology.getOntologyID().ontologyIRI).toBeUndefined();
    expect(manager.getOntology(rootID)).toBe(existing);
    expect(
      [...ontology.getAnnotations()].map(({ value }) => value.value),
    ).toEqual(
      expect.arrayContaining(["urn:consumer:root", "urn:consumer:child"]),
    );
    expect(ontology.getAnnotations().size).toBe(2);
  });

  it("avoids claiming an occupied original ID when several fallback IDs survive", async () => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
      documentLoader: {
        load: async (iri) =>
          source(`<${iri.value}-actual> a owl:Ontology .`, iri.value),
      },
    });
    const rootID = manager
      .getOWLDataFactory()
      .getOWLOntologyID(IRI.create("urn:consumer:root"));
    const original = manager.createOntology(rootID);
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(
        ":root a owl:Ontology; owl:imports :a, :b; rdfs:isDefinedBy :root . :Member a owl:Class .",
        "urn:consumer:second-document",
      ),
      { parsingMode: "compatible" },
    );
    expect(ontology.getOntologyID().ontologyIRI).toBeUndefined();
    expect(manager.getOntology(rootID)).toBe(original);
  });

  it.each([
    ["java-owlapi-5.5.1", true, undefined],
    ["java-owlapi-5.5.1", false, "urn:consumer:root"],
    ["normative-v1", true, "urn:consumer:root"],
  ])(
    "gets the %s ontology identity with all candidates annotated set to %s",
    async (behaviorProfileId, selfReference, expected) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
        documentLoader: {
          load: async (iri) => source(":child a owl:Ontology .", iri.value),
        },
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(`:root a owl:Ontology; owl:imports :child; rdfs:isDefinedBy :child .
          ${selfReference ? ":root rdfs:isDefinedBy :root ." : ""}
          :Member a owl:Class .`),
        { parsingMode: "compatible" },
      );
      expect(ontology.getOntologyID().ontologyIRI?.value).toBe(expected);
    },
  );

  it("retains non-IRI imports outside the selected header as unparsed triples", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(
        ':root a owl:Ontology . :secondary a owl:Ontology; owl:imports "not an IRI" . :other owl:imports _:invalid .',
      ),
      { parsingMode: "compatible" },
    );
    expect([...ontology.getImportsDeclarations()]).toEqual([]);
    expect(
      manager
        .getOntologyFormat(ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples(),
    ).toHaveLength(2);
    await expect(
      manager.loadOntologyFromOntologyDocument(
        source(
          ':bad a owl:Ontology; owl:imports "not an IRI" .',
          "urn:consumer:bad",
        ),
        { parsingMode: "compatible" },
      ),
    ).rejects.toThrow("owl:imports requires an IRI object");
  });
  it("preserves compatible annotation recovery for range-only predicates", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(':p rdfs:range rdfs:Literal . :C a owl:Class; :p "x" .'),
      { parsingMode: "compatible" },
    );
    expect([
      ...ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
    ]).toHaveLength(1);
    expect([
      ...ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM),
    ]).toEqual([]);
    expect([...ontology.getIndividualsInSignature()]).toEqual([]);
  });

  it.each(["restriction", "declared", "imported", "inverse", "class range"])(
    "uses the Java resource assertion role supplied by %s",
    async (evidence) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          load: async (iri) =>
            source(
              ":types a owl:Ontology . :p a owl:ObjectProperty .",
              iri.value,
            ),
        },
      });
      const declaration = {
        restriction: "",
        declared: ":p a owl:ObjectProperty .",
        imported: ":root owl:imports :types .",
        inverse: ":p owl:inverseOf :inverse .",
        "class range": ":p rdfs:range :D .",
      }[evidence];
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(`:root a owl:Ontology . ${declaration}
          :C a owl:Class; rdfs:subClassOf [ a owl:Restriction;
            owl:onProperty :p; owl:someValuesFrom :D ] .
          :D a owl:Class .
          :subject a owl:NamedIndividual; :p :target .
          :target a owl:NamedIndividual .`),
        { parsingMode: "compatible" },
      );
      const df = manager.getOWLDataFactory();
      const property = IRI.create("urn:consumer:p");
      const subject = IRI.create("urn:consumer:subject");
      const target = IRI.create("urn:consumer:target");
      const objectProperty = df.getOWLObjectProperty(property);
      expect(
        ontology.containsAxiom(
          df.getOWLSubClassOfAxiom(
            df.getOWLClass(IRI.create("urn:consumer:C")),
            df.getOWLObjectSomeValuesFrom(
              objectProperty,
              df.getOWLClass(IRI.create("urn:consumer:D")),
            ),
          ),
        ),
      ).toBe(true);
      expect(
        ontology.containsAxiom(
          df.getOWLAnnotationAssertionAxiom(
            df.getOWLAnnotationProperty(property),
            subject,
            target,
          ),
        ),
      ).toBe(evidence === "restriction");
      expect(
        ontology.containsAxiom(
          df.getOWLObjectPropertyAssertionAxiom(
            objectProperty,
            df.getOWLNamedIndividual(subject),
            df.getOWLNamedIndividual(target),
          ),
        ),
      ).toBe(evidence !== "restriction");
    },
  );

  it.each([false, true])(
    "requires roles on both Java equivalent properties when other end declared is %s",
    async (typedOtherEnd) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(`:root a owl:Ontology . :p a owl:ObjectProperty; owl:equivalentProperty :q .
          [] a owl:Axiom; owl:annotatedSource :p; owl:annotatedProperty owl:equivalentProperty;
            owl:annotatedTarget :q; rdfs:comment "Evidence" .
          ${typedOtherEnd ? ":q a owl:ObjectProperty ." : ""}`),
        { parsingMode: "compatible" },
      );
      expect(
        ontology.getAxiomsByType(K.EQUIVALENT_OBJECT_PROPERTIES_AXIOM).size,
      ).toBe(Number(typedOtherEnd));
      expect(ontology.getAxiomCount()).toBe(typedOtherEnd ? 3 : 1);
      expect(
        ontology.getAxiomsByType(K.EQUIVALENT_DATA_PROPERTIES_AXIOM).size,
      ).toBe(0);
      expect(
        [...ontology.getAxiomsByType(K.DECLARATION_AXIOM)].map(
          (a) => a.toStructuralTuple()[1],
        ),
      ).toEqual(
        (typedOtherEnd ? ["p", "q"] : ["p"]).map((name) => [
          "OWLObjectProperty",
          ["IRI", "urn:consumer:" + name],
        ]),
      );
      expect(pendingOf(manager, ontology)).toEqual(
        typedOtherEnd
          ? []
          : [
              {
                subject: namedTerm("urn:consumer:p"),
                predicate: namedTerm(owlNS + "equivalentProperty"),
                object: namedTerm("urn:consumer:q"),
              },
            ],
      );
      if (typedOtherEnd) {
        const [equivalence] = ontology.getAxiomsByType(
          K.EQUIVALENT_OBJECT_PROPERTIES_AXIOM,
        );
        expect(equivalence.annotations).toMatchObject([
          {
            property: {
              iri: { value: "http://www.w3.org/2000/01/rdf-schema#comment" },
            },
            value: { lexicalForm: "Evidence" },
          },
        ]);
      }
    },
  );
  it.each([true, false])(
    "retains a resource on the negative assertion node independently of metadata (annotations %s)",
    async (loadAnnotationAxioms) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(`:root a owl:Ontology . :p a owl:ObjectProperty .
        [] a owl:NegativePropertyAssertion; owl:sourceIndividual :a;
          owl:assertionProperty :p; owl:targetIndividual :b; :unclaimed :value .
        :C a owl:Class . [] a :C; :metadata :value .`),
        { parsingMode: "compatible", loadAnnotationAxioms },
      );
      expect(ontology.getAxiomCount()).toBe(4 + Number(loadAnnotationAxioms));
      const [negative] = ontology.getAxiomsByType(
        K.NEGATIVE_OBJECT_PROPERTY_ASSERTION_AXIOM,
      );
      expect(negative.toStructuralTuple()).toEqual([
        "OWLNegativeObjectPropertyAssertionAxiom",
        ["OWLObjectProperty", ["IRI", "urn:consumer:p"]],
        ["OWLNamedIndividual", ["IRI", "urn:consumer:a"]],
        ["OWLNamedIndividual", ["IRI", "urn:consumer:b"]],
        [
          [
            "OWLAnnotation",
            ["OWLAnnotationProperty", ["IRI", "urn:consumer:unclaimed"]],
            ["IRI", "urn:consumer:value"],
            [],
          ],
        ],
      ]);
      const [assertion] = ontology.getAxiomsByType(K.CLASS_ASSERTION_AXIOM);
      expect(assertion.classExpression.iri.value).toBe("urn:consumer:C");
      expect(assertion.individual.kind).toBe(K.ANONYMOUS_INDIVIDUAL);
      const annotations = [
        ...ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM),
      ];
      expect(annotations.map((a) => a.toStructuralTuple())).toEqual(
        loadAnnotationAxioms
          ? [
              [
                "OWLAnnotationAssertionAxiom",
                ["OWLAnnotationProperty", ["IRI", "urn:consumer:metadata"]],
                assertion.individual.toStructuralTuple(),
                ["IRI", "urn:consumer:value"],
                [],
              ],
            ]
          : [],
      );
      expect(pendingOf(manager, ontology)).toEqual([]);
    },
  );

  it.each([
    ["unique existential", "owl:someValuesFrom :C", "owl:someValuesFrom :C", 1],
    [
      "qualified minimum",
      'owl:onClass :C; owl:minQualifiedCardinality "2"^^xsd:nonNegativeInteger',
      'owl:onClass :C; owl:minQualifiedCardinality "2"^^xsd:nonNegativeInteger',
      1,
    ],
    ["ambiguous source", "owl:someValuesFrom :C", "owl:someValuesFrom :C", 2],
    [
      "different filler",
      "owl:someValuesFrom :Other",
      "owl:someValuesFrom :C",
      1,
    ],
    ["different operator", "owl:allValuesFrom :C", "owl:someValuesFrom :C", 1],
    ["missing source", "owl:someValuesFrom :C", "owl:someValuesFrom :C", 0],
  ])(
    "attaches detached subclass annotations only to an exact asserted target for %s",
    async (label, asserted, reified, baseCount) => {
      const manager = OWLManager.createOWLOntologyManager();
      const restriction = (body) =>
        `[ a owl:Restriction; owl:onProperty :p; ${body} ]`;
      const document = source(`:root a owl:Ontology .
        :p a owl:ObjectProperty . :C a owl:Class . :Other a owl:Class . :Sub a owl:Class .
        ${Array.from({ length: baseCount }, () => `:Sub rdfs:subClassOf ${restriction(asserted)} .`).join("\n")}
        [] a owl:Axiom; owl:annotatedSource :Sub; owl:annotatedProperty rdfs:subClassOf;
          owl:annotatedTarget ${restriction(reified)}; rdfs:comment "Evidence" .`);
      const ontology = await manager.loadOntologyFromOntologyDocument(
        document,
        { parsingMode: "compatible" },
      );
      const [subclass] = ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM);
      const matched =
        label === "unique existential" || label === "qualified minimum";
      if (baseCount) expect(subclass.annotations).toHaveLength(Number(matched));
      else expect(subclass).toBeUndefined();
      const unparsed = manager
        .getOntologyFormat(ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples();
      expect(
        unparsed.some(
          ({ predicate }) =>
            predicate.value === "http://www.w3.org/2000/01/rdf-schema#comment",
        ),
      ).toBe(!matched);
    },
  );

  it.each(["shared target", "annotations disabled", "strict", "preserve"])(
    "keeps detached targets outside compatible recovery for %s",
    async (mode) => {
      const manager = OWLManager.createOWLOntologyManager();
      const document = source(`:root a owl:Ontology .
        :p a owl:ObjectProperty . :C a owl:Class . :Sub a owl:Class .
        :Sub rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :C ] .
        _:target a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :C .
        [] a owl:Axiom; owl:annotatedSource :Sub; owl:annotatedProperty rdfs:subClassOf;
          owl:annotatedTarget _:target; rdfs:comment "Evidence" .
        ${mode === "shared target" ? ":Other a owl:Class; rdfs:subClassOf _:target ." : ""}`);
      const load = manager.loadOntologyFromOntologyDocument(document, {
        parsingMode:
          mode === "strict" || mode === "preserve" ? mode : "compatible",
        loadAnnotationAxioms: mode !== "annotations disabled",
      });
      if (mode === "strict" || mode === "preserve") {
        await expect(load).rejects.toMatchObject({
          code: "UNSUPPORTED_CONSTRUCT",
        });
        return;
      }
      const ontology = await load;
      const subclassAxioms = [...ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM)];
      expect(subclassAxioms).toHaveLength(mode === "shared target" ? 2 : 1);
      expect(
        subclassAxioms.every(({ annotations }) => annotations.length === 0),
      ).toBe(true);
    },
  );
  it("leaves range-only untyped properties unparsed when a datatype is imported", async () => {
    const manager = OWLManager.createOWLOntologyManager({
      documentLoader: {
        load: async (iri) => {
          expect(iri.value).toBe("urn:consumer:types");
          return source(
            ":types a owl:Ontology . :D a rdfs:Datatype .",
            iri.value,
          );
        },
      },
    });
    const result = await manager.loadOntologyGraphFromOntologyDocument(
      source(":root a owl:Ontology; owl:imports :types . :p rdfs:range :D ."),
      { parsingMode: "compatible" },
    );
    expect(result.importsClosure).toHaveLength(2);
    expect([
      ...result.ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM),
    ]).toEqual([]);
    expect(
      manager
        .getOntologyFormat(result.ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples(),
    ).toEqual([
      {
        subject: { termType: "NamedNode", value: "urn:consumer:p" },
        predicate: {
          termType: "NamedNode",
          value: "http://www.w3.org/2000/01/rdf-schema#range",
        },
        object: { termType: "NamedNode", value: "urn:consumer:D" },
      },
    ]);
  });
  it("loads secondary-header imports through the ordinary diamond/cycle closure", async () => {
    const calls = [];
    const documents = {
      "urn:consumer:a": `:a a owl:Ontology; owl:imports :shared .`,
      "urn:consumer:b": `:b a owl:Ontology; owl:imports :shared . :ImportedOnly a owl:Class .`,
      "urn:consumer:shared": `:shared a owl:Ontology; owl:imports :root .`,
    };
    const manager = OWLManager.createOWLOntologyManager({
      documentLoader: {
        load: async (iri) => {
          calls.push(iri.value);
          if (!Object.hasOwn(documents, iri.value))
            throw new Error("unexpected import");
          return source(documents[iri.value], iri.value);
        },
      },
    });
    const result = await manager.loadOntologyGraphFromOntologyDocument(
      source(root),
      { parsingMode: "compatible" },
    );
    expect(new Set(calls)).toEqual(new Set(Object.keys(documents)));
    expect(calls).toHaveLength(3);
    expect(result.importsClosure).toHaveLength(4);
    expect(
      result.importsClosure.some((ontology) =>
        [...ontology.getClassesInSignature()].some(
          (c) => c.iri.value === "urn:consumer:ImportedOnly",
        ),
      ),
    ).toBe(true);
    expect(result.ontology.getOntologyID().ontologyIRI.value).toBe(
      "urn:consumer:root",
    );
    expect(
      [...result.ontology.getAnnotations()].map((a) => a.value.lexicalForm),
    ).toEqual(["selected"]);
    expect(
      [...result.ontology.getAxiomsByType(K.ANNOTATION_ASSERTION_AXIOM)].some(
        (a) =>
          a.subject.value === "urn:consumer:secondary" &&
          a.value.lexicalForm === "secondary",
      ),
    ).toBe(true);
    expect(
      result.documents[0].context.format
        .getOntologyLoaderMetaData()
        .getHeaderState(),
    ).toBe("PARSED_MULTIPLE_HEADERS");
  });

  it("does not publish a partial graph when a secondary-header import fails", async () => {
    const manager = OWLManager.createOWLOntologyManager({
      documentLoader: {
        load: async (iri) => {
          if (iri.value === "urn:consumer:b")
            throw new Error("unavailable secondary import");
          return source(`:a a owl:Ontology .`, iri.value);
        },
      },
    });
    await expect(
      manager.loadOntologyGraphFromOntologyDocument(source(root), {
        parsingMode: "compatible",
      }),
    ).rejects.toMatchObject({ code: "UNLOADABLE_IMPORT" });
    expect(
      manager.getOntology(
        manager
          .getOWLDataFactory()
          .getOWLOntologyID(IRI.create("urn:consumer:root")),
      ),
    ).toBeUndefined();
    expect(
      manager.getOntology(
        manager
          .getOWLDataFactory()
          .getOWLOntologyID(IRI.create("urn:consumer:a")),
      ),
    ).toBeUndefined();
  });

  it("reconstructs inverse and domain/range axioms for an indirectly typed functional object property", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(`
      :root a owl:Ontology . :C a owl:Class . :q a owl:ObjectProperty .
      :p a owl:FunctionalProperty; owl:inverseOf :q; rdfs:domain :C; rdfs:range :C .`),
      { parsingMode: "compatible" },
    );
    const df = manager.getOWLDataFactory();
    const p = df.getOWLObjectProperty(IRI.create("urn:consumer:p"));
    const q = df.getOWLObjectProperty(IRI.create("urn:consumer:q"));
    const c = df.getOWLClass(IRI.create("urn:consumer:C"));
    for (const expected of [
      df.getOWLInverseObjectPropertiesAxiom(p, q),
      df.getOWLFunctionalObjectPropertyAxiom(p),
      df.getOWLObjectPropertyDomainAxiom(p, c),
      df.getOWLObjectPropertyRangeAxiom(p, c),
    ])
      expect(
        [...ontology.getAxioms()].some((axiom) => axiom.equals(expected)),
      ).toBe(true);
    expect(
      manager
        .getOntologyFormat(ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples(),
    ).toEqual([]);
  });

  it.each(["strict", "preserve"])(
    "keeps %s multi-header rejection",
    async (parsingMode) => {
      const manager = OWLManager.createOWLOntologyManager();
      await expect(
        manager.loadOntologyGraphFromOntologyDocument(source(root), {
          parsingMode,
        }),
      ).rejects.toThrow();
    },
  );

  it.each(["limit", "abort"])(
    "applies the existing %s boundary to secondary-header imports",
    async (failure) => {
      const controller = new AbortController();
      const cancellation = new Error("cancelled secondary import");
      const manager = OWLManager.createOWLOntologyManager({
        documentLoader: {
          load: async (iri) => {
            if (failure === "abort" && iri.value === "urn:consumer:b")
              controller.abort(cancellation);
            return source(`<${iri.value}> a owl:Ontology .`, iri.value);
          },
        },
      });
      const result = manager.loadOntologyGraphFromOntologyDocument(
        source(root),
        {
          parsingMode: "compatible",
          signal: controller.signal,
          ...(failure === "limit" ? { maxImportCount: 1 } : {}),
        },
      );
      if (failure === "abort") await expect(result).rejects.toBe(cancellation);
      else
        await expect(result).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
        });
      expect(
        manager.getOntology(
          manager
            .getOWLDataFactory()
            .getOWLOntologyID(IRI.create("urn:consumer:root")),
        ),
      ).toBeUndefined();
    },
  );

  it("keeps view admission separate from datatype/profile assessment", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(`
      :p a owl:DatatypeProperty; rdfs:range xsd:time . xsd:time a rdfs:Datatype .
      :i :p "12:00:00"^^xsd:time, "verbatim"^^:Custom, "bad"^^xsd:integer .`),
      { parsingMode: "preserve" },
    );
    expect(
      [...ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM)].map(
        (a) => [a.value.lexicalForm, a.value.datatype.iri.value],
      ),
    ).toEqual(
      expect.arrayContaining([
        ["12:00:00", "http://www.w3.org/2001/XMLSchema#time"],
        ["verbatim", "urn:consumer:Custom"],
        ["bad", "http://www.w3.org/2001/XMLSchema#integer"],
      ]),
    );
    const report = await new OWL2DLProfile().checkOntology(ontology, {
      sourceAssessment: true,
    });
    expect(report.sourceAssessment.violations).toContainEqual(
      expect.objectContaining({
        code: "LITERAL_LEXICAL_SPACE",
        datatype: "http://www.w3.org/2001/XMLSchema#integer",
      }),
    );
    for (const datatype of [
      "http://www.w3.org/2001/XMLSchema#time",
      "urn:consumer:Custom",
    ])
      expect(report.sourceAssessment.unverifiedChecks).toContainEqual(
        expect.objectContaining({
          code: "DATATYPE_NOT_IN_SUPPORTED_MAP",
          datatype,
        }),
      );
  });

  it("discovers a headerless compatible import without inventing an explicit header", async () => {
    const manager = OWLManager.createOWLOntologyManager({
      documentLoader: {
        load: async (iri) => source(`:ImportedOnly a owl:Class .`, iri.value),
      },
    });
    const result = await manager.loadOntologyGraphFromOntologyDocument(
      source(`:document owl:imports :child .`),
      { parsingMode: "compatible" },
    );
    expect(result.importsClosure).toHaveLength(2);
    expect(
      result.documents[0].context.format
        .getOntologyLoaderMetaData()
        .getHeaderState(),
    ).toBe("PARSED_ZERO_HEADERS");
    expect(result.ontology.getOntologyID().ontologyIRI).toBeUndefined();
  });
});
