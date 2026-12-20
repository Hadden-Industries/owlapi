import { afterAll, describe, expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";

// Exercise the real Java manager, parser selection, both transactions and
// publication. Only the private reader switch differs from the public build.
const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
afterAll(() => jest.unstable_unmockModule(seam));
const {
  IRI,
  OWLManager,
  OWLDataFactory,
  OWLOntologyLoaderConfiguration,
  StringDocumentSource,
  StreamDocumentSource,
} = await import("../../index.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { createTurtleSyntaxAdapter } =
  await import("../parsing/rdf/n3SyntaxAdapter.js");
const { traceManagerIndex } =
  await import("../../util/owlapi-reference/java-traversal-effects.mjs");
const java = "java-owlapi-5.5.1";
const root = "urn:roles:root";
const leaf = "urn:roles:leaf";
const retrieval = "urn:roles:document";
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const owl = "http://www.w3.org/2002/07/owl#";
const iri = (value) => ["IRI", value];
const entity = (kind, value) => ["OWL" + kind, iri(value)];
const string = entity("Datatype", "http://www.w3.org/2001/XMLSchema#string");
const cls = (value) => entity("Class", "urn:roles:" + value);
const annotation = (property, value) => [
  "OWLAnnotation",
  entity("AnnotationProperty", property),
  value,
  [],
];
const label = (text) =>
  annotation(rdfs + "label", ["OWLLiteral", text, "", string]);
const tuples = (values) => [...values].map((a) => a.toStructuralTuple());
function expectSet(actual, expected) {
  expect(actual).toHaveLength(expected.length);
  expect(actual).toEqual(expect.arrayContaining(expected));
}
function expectClosure(closure, ...members) {
  const actual = [...closure];
  expect(actual).toHaveLength(members.length);
  for (const member of members) expect(actual).toContain(member);
}
const fixtures = new Map(traversalCases.map((f) => [f.id, f]));
// The five recorded Brick import identities, in source order. The release
// selects quantitykind. Its copied IRI set fixes the remaining order.
const brickImports = [
  "http://data.ashrae.org/bacnet",
  "http://qudt.org/3.3.0/vocab/quantitykind",
  "http://qudt.org/3.3.0/vocab/unit",
  "https://w3id.org/rec",
  "https://w3id.org/rec/recimports",
];
const brickOrder = [1, 2, 0, 3, 4].map((i) => brickImports[i]);
const brick =
  prefixes +
  `:root a owl:Ontology; owl:imports ${brickImports.map((value) => "<" + value + ">").join(", ")}; rdfs:isDefinedBy :root .`;
const distinctBrick = brick + " :Member a owl:Class .";
function expectBrick(ontology, loader) {
  expect([...ontology.getAxioms()]).toEqual([]);
  expect(tuples(ontology.getAnnotations())).toEqual([
    annotation(rdfs + "isDefinedBy", iri(root)),
  ]);
  expectSet(
    [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
    brickImports,
  );
  expect(loader.getUnparsedTriples()).toEqual([]);
}
async function expectBrickCollision(loading) {
  await expect(loading).rejects.toMatchObject({
    code: "ONTOLOGY_STATE_INVALID",
    reason: "RDF_HEADER_ID_COLLISION",
  });
  const error = await loading.catch((e) => e);
  expect(
    error.ontologyIDs.map((candidate) => candidate.ontologyIRI.value),
  ).toEqual(brickOrder);
}

function setup(preload = [], behaviorProfileId = java, resolve) {
  const load = jest.fn(async (iri) => {
    if (!resolve) throw new Error("Unexpected document load " + iri.value);
    return new StringDocumentSource(`Ontology(<${resolve(iri.value)}>)`, {
      format: "functional",
      documentIRI: iri.value,
    });
  });
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId,
    documentLoader: { load },
  });
  const index = traceManagerIndex(manager);
  const id = (name) =>
    manager.getOWLDataFactory().getOWLOntologyID(IRI.create(name));
  const prior = new Map(
    preload.map((name) => [name, manager.createOntology(id(name))]),
  );
  const documents = new Map(
    preload.map((name) => [
      name,
      index.getOntologyByDocumentIRI(IRI.create(name)),
    ]),
  );
  const checkPrior = () => {
    for (const [name, old] of prior) {
      expect(manager.getOntology(id(name))).toBe(old);
      expect(index.getOntologyByDocumentIRI(IRI.create(name))).toBe(
        documents.get(name),
      );
      if (behaviorProfileId === java) expect(documents.get(name)).toBe(old);
      expect([
        ...old.getAxioms(),
        ...old.getAnnotations(),
        ...old.getImportsDeclarations(),
      ]).toEqual([]);
    }
    if (!resolve) expect(load).not.toHaveBeenCalled();
  };
  return { manager, index, prior, id, checkPrior, load };
}

function input(text, route, documentIRI) {
  const metadata = { documentIRI, ...(route.auto ? {} : { format: "turtle" }) };
  if (!route.stream) return new StringDocumentSource(text, metadata);
  return new StreamDocumentSource(function* () {
    const bytes = new TextEncoder().encode(text);
    for (let i = 0; i < bytes.length; i += 7) yield bytes.subarray(i, i + 7);
  }, metadata);
}
function metadata(manager, ontology) {
  return manager.getOntologyFormat(ontology).getOntologyLoaderMetaData();
}
function registered(manager, ontology, name, version) {
  const id = ontology.getOntologyID();
  expect(id.ontologyIRI?.value).toBe(name);
  expect(id.versionIRI?.value).toBe(version);
  expect(manager.getOntology(id)).toBe(ontology);
}
const routes = [false, true].flatMap((auto) =>
  [false, true].map((stream) => ({ auto, stream })),
);
describe.each(routes)(
  "private Java headers (automatic $auto, stream $stream)",
  (route) => {
    function read(manager, text, options = {}, documentIRI = retrieval) {
      return manager.loadOntologyGraphFromOntologyDocument(
        input(text, route, documentIRI),
        { parsingMode: "compatible", ...options },
      );
    }
    test("E3 filters both occupied candidates before publishing an anonymous ontology", async () => {
      const fixture = fixtures.get("E3");
      const { manager, index, prior, checkPrior } = setup(fixture.preload);
      const { ontology, documents, importsClosure } = await read(
        manager,
        fixture.text,
      );
      registered(manager, ontology, undefined);
      expect(index.getOntologyByDocumentIRI(IRI.create(retrieval))).toBe(
        ontology,
      );
      expect(index.ontologies()).toHaveLength(3);
      expect(documents).toHaveLength(1);
      expect(documents[0].ontology).toBe(ontology);
      expectClosure(importsClosure, ontology, prior.get(leaf));
      expect(
        [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
      ).toEqual([leaf]);
      expect(tuples(ontology.getAxioms())).toEqual([
        [
          "OWLDatatypeDefinitionAxiom",
          entity("Datatype", "urn:roles:D"),
          string,
          [],
        ],
      ]);
      expectSet(
        tuples(ontology.getAnnotations()),
        [root, leaf].map((value) => annotation("urn:roles:q", iri(value))),
      );
      expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
      checkPrior();
    });

    test.each(["E10", "E10-typed", "E11", "E11-typed"])(
      "%s retains only eligible header values and structural statements",
      async (name) => {
        const isLabel = name.startsWith("E10");
        const property = entity(
          "DataProperty",
          isLabel ? "urn:roles:q" : rdfs + "subClassOf",
        );
        const expected = [
          ["OWLDeclarationAxiom", property, []],
          [
            "OWLSubClassOfAxiom",
            cls("C"),
            ["OWLDataSomeValuesFrom", [property], string],
            [],
          ],
        ];
        if (!isLabel)
          expected.push(["OWLSubClassOfAxiom", cls("root"), cls("x"), []]);
        for (const loadAnnotationAxioms of [false, true]) {
          const { manager, checkPrior } = setup();
          const { ontology } = await read(manager, fixtures.get(name).text, {
            loadAnnotationAxioms,
          });
          registered(manager, ontology, root);
          expectSet(tuples(ontology.getAxioms()), expected);
          expect(tuples(ontology.getAnnotations())).toEqual(
            isLabel ? [label("hi")] : [],
          );
          expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
          checkPrior();
        }
      },
    );

    test.each([true, false])(
      "Q4 keeps the selected version and label with a secondary import (base match %s)",
      async (matchBase) => {
        const base = "https://example.org/terms/";
        const catalog = "https://example.org/catalog.ttl";
        const text = `@base <${base}> .
      @prefix owl: <${owl}> . @prefix rdfs: <${rdfs}> .
      <urn:x> a owl:Ontology; owl:imports <${leaf}>; rdfs:label "secondary" .
      <${catalog}> a owl:Ontology; owl:versionIRI <urn:catalog:v1>; rdfs:label "catalog" .
      ${matchBase ? '<> a owl:Ontology; owl:versionIRI <urn:base:v1>; rdfs:label "base" .' : ""}`;
        const { manager, prior, checkPrior } = setup([leaf]);
        const { ontology, documents, importsClosure } = await read(
          manager,
          text,
          {},
          catalog,
        );
        const selected = matchBase ? base : catalog;
        const chosen = matchBase ? "base" : "catalog";
        registered(manager, ontology, selected, `urn:${chosen}:v1`);
        expect(tuples(ontology.getAnnotations())).toEqual([label(chosen)]);
        const others = [["urn:x", "secondary"]];
        if (matchBase) others.push([catalog, "catalog"]);
        for (const [subject, value] of others)
          expect(tuples(ontology.getAxioms())).toContainEqual([
            "OWLAnnotationAssertionAxiom",
            label(value)[1],
            iri(subject),
            label(value)[2],
            [],
          ]);
        expect(
          [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
        ).toEqual([leaf]);
        expectClosure(importsClosure, ontology, prior.get(leaf));
        const names = matchBase ? ["urn:x", catalog, base] : ["urn:x", catalog];
        expect(
          documents[0].context.diagnostics.filter(
            (d) => d.code === "RDF_MULTIPLE_ONTOLOGY_HEADERS",
          ),
        ).toEqual([
          expect.objectContaining({
            severity: "warning",
            candidateOntologyIRIs: names,
            observed: names.length,
            selectedOntologyIRI: selected,
          }),
        ]);
        checkPrior();
      },
    );

    test.each([true, false])(
      "first candidate survives when import is first %s",
      async (first) => {
        const { manager, prior, checkPrior } = setup([leaf]);
        const link = ":a owl:imports :leaf .",
          header = ":root a owl:Ontology .";
        const { ontology, importsClosure } = await read(
          manager,
          prefixes + (first ? [link, header] : [header, link]).join(" "),
        );
        registered(manager, ontology, first ? "urn:roles:a" : root);
        expectClosure(importsClosure, ontology, prior.get(leaf));
        expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
        checkPrior();
      },
    );

    test.each([java, "normative-v1"])(
      "an import without an explicit header follows %s identity rules",
      async (profile) => {
        const { manager, prior, checkPrior } = setup([leaf], profile);
        const { ontology, importsClosure } = await read(
          manager,
          prefixes + ":root owl:imports :leaf .",
        );
        registered(manager, ontology, profile === java ? root : undefined);
        expect(metadata(manager, ontology).getHeaderState()).toBe(
          profile === java ? "PARSED_ONE_HEADER" : "PARSED_ZERO_HEADERS",
        );
        expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
        expect(
          [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
        ).toEqual([leaf]);
        expectClosure(importsClosure, ontology, prior.get(leaf));
        checkPrior();
      },
    );

    test("a surviving occupied original still collides and preserves both registrations", async () => {
      const { manager, index, prior, checkPrior } = setup([leaf, root]);
      await expect(
        read(manager, prefixes + ":root a owl:Ontology; owl:imports :leaf ."),
      ).rejects.toMatchObject({ code: "ONTOLOGY_STATE_INVALID" });
      expect(index.ontologies()).toHaveLength(prior.size);
      checkPrior();
    });

    test("an annotation can exclude the imported candidate while the original survives", async () => {
      const { manager, checkPrior } = setup([leaf]);
      const { ontology } = await read(
        manager,
        prefixes +
          ':root a owl:Ontology; owl:imports :leaf; rdfs:isDefinedBy :leaf; rdfs:label "root" .',
      );
      registered(manager, ontology, root);
      expectSet(tuples(ontology.getAnnotations()), [
        label("root"),
        annotation(rdfs + "isDefinedBy", iri(leaf)),
      ]);
      expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
      checkPrior();
    });

    test("annotation values on both import endpoints can remove the occupied original and the leaf", async () => {
      const { manager, prior, checkPrior } = setup([leaf, root]);
      const { ontology, importsClosure } = await read(
        manager,
        prefixes +
          ":root a owl:Ontology; owl:imports :leaf; rdfs:isDefinedBy :root . :leaf rdfs:isDefinedBy :leaf . :Member a owl:Class .",
      );
      registered(manager, ontology, undefined);
      expectClosure(importsClosure, ontology, prior.get(leaf));
      expectSet(
        tuples(ontology.getAnnotations()),
        [root, leaf].map((name) => annotation(rdfs + "isDefinedBy", iri(name))),
      );
      expect(tuples(ontology.getAxioms())).toEqual([
        ["OWLDeclarationAxiom", cls("Member"), []],
      ]);
      expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
      checkPrior();
    });

    test("an occupied original does not replace available fallback identities", async () => {
      const imported = ["urn:roles:a", "urn:roles:b"];
      const { manager, checkPrior, id } = setup(
        [root],
        java,
        (name) => name + "-actual",
      );
      const { ontology, importsClosure } = await read(
        manager,
        prefixes +
          ":root a owl:Ontology; owl:imports :a, :b; rdfs:isDefinedBy :root . :Member a owl:Class .",
      );
      registered(manager, ontology, undefined);
      const loaded = imported.map((name) =>
        manager.getOntology(id(name + "-actual")),
      );
      expectClosure(importsClosure, ontology, ...loaded);
      expect(tuples(ontology.getAnnotations())).toEqual([
        annotation(rdfs + "isDefinedBy", iri(root)),
      ]);
      expect(tuples(ontology.getAxioms())).toEqual([
        ["OWLDeclarationAxiom", cls("Member"), []],
      ]);
      expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
      checkPrior();
    });

    test.each([true, false])(
      "direct Brick translation retains the ordered candidates (annotations %s)",
      async (loadAnnotationAxioms) => {
        // No manager index intervenes in a direct translation.
        const options = {
          behaviorProfileId: java,
          parsingMode: "compatible",
          loadAnnotationAxioms,
        };
        const configuration = new OWLOntologyLoaderConfiguration(options);
        const { dataset, baseIRI } = await createTurtleSyntaxAdapter().parse(
          input(brick, route, retrieval),
          configuration,
        );
        try {
          const { ontology, context } = await new RdfToOwlTranslator({
            dataFactory: new OWLDataFactory(options),
          }).translate(dataset, {
            configuration,
            baseIRI,
            documentIRI: retrieval,
          });
          expect(ontology.getOntologyID().ontologyIRI.value).toBe(
            brickOrder[0],
          );
          expect(ontology.getOntologyID().versionIRI).toBeUndefined();
          expect(
            context.javaRdfOntologyIdCandidates.map((id) => [
              id.ontologyIRI.value,
              id.versionIRI,
            ]),
          ).toEqual(brickOrder.map((name) => [name, undefined]));
          expectBrick(ontology, context.loaderMetaData);
        } finally {
          dataset.release();
        }
      },
    );

    test.each([true, false])(
      "the manager preserves preloaded equal models and the original Brick ID (annotations %s)",
      async (loadAnnotationAxioms) => {
        // A filtered original with several alternatives stays registered at
        // its own available ID. Existing import registrations remain intact.
        for (const version of [undefined, "urn:roles:v1"]) {
          const { manager, index, prior, checkPrior } = setup(brickImports);
          const text = version
            ? brick + " :root owl:versionIRI <" + version + "> ."
            : brick;
          const { ontology, importsClosure, documents } = await read(
            manager,
            text,
            { loadAnnotationAxioms },
          );
          registered(manager, ontology, root, version);
          expect(index.getOntologyByDocumentIRI(IRI.create(retrieval))).toBe(
            ontology,
          );
          expect(index.ontologies()).toHaveLength(6);
          expectClosure(importsClosure, ontology, ...prior.values());
          expect(documents).toHaveLength(1);
          expectBrick(ontology, metadata(manager, ontology));
          checkPrior();
        }
      },
    );

    test.each([true, false])(
      "the distinct Brick model cannot replace any preloaded import (annotations %s)",
      async (loadAnnotationAxioms) => {
        const { manager, index, id, checkPrior } = setup(brickImports);
        await expectBrickCollision(
          read(manager, distinctBrick, { loadAnnotationAxioms }),
        );
        expect(manager.getOntology(id(root))).toBeUndefined();
        expect(
          index.getOntologyByDocumentIRI(IRI.create(retrieval)),
        ).toBeUndefined();
        expect(index.ontologies()).toHaveLength(5);
        checkPrior();
      },
    );

    test("the reduced Brick collision leaves every completed import registered", async () => {
      const { manager, index, id, load } = setup([], java, (name) => name);
      await expectBrickCollision(read(manager, distinctBrick));
      expectSet(
        load.mock.calls.map(([requested]) => requested.value),
        brickImports,
      );
      expect(manager.getOntology(id(root))).toBeUndefined();
      expect(index.ontologies()).toHaveLength(brickImports.length);
      for (const name of brickImports)
        expect(manager.getOntology(id(name))).toBeDefined();
    });

    test("a secondary literal import is residual but a malformed selected import fails", async () => {
      const { manager, checkPrior } = setup();
      const { ontology } = await read(
        manager,
        prefixes +
          ':root a owl:Ontology . :secondary a owl:Ontology; owl:imports "not an IRI" .',
      );
      registered(manager, ontology, root);
      expect([...ontology.getImportsDeclarations()]).toEqual([]);
      expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([
        expect.objectContaining({
          subject: { termType: "NamedNode", value: "urn:roles:secondary" },
          predicate: { termType: "NamedNode", value: owl + "imports" },
          object: expect.objectContaining({
            termType: "Literal",
            value: "not an IRI",
          }),
        }),
      ]);
      await expect(
        read(
          manager,
          prefixes + ':bad a owl:Ontology; owl:imports "not an IRI" .',
          {},
          "urn:roles:bad-document",
        ),
      ).rejects.toMatchObject({
        code: "UNPARSABLE_ONTOLOGY",
        errors: expect.arrayContaining([
          expect.objectContaining({
            code: "OWL_SYNTAX_ERROR",
            message: "owl:imports requires an IRI object",
            predicate: owl + "imports",
          }),
        ]),
      });
      checkPrior();
    });
  },
);
