import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const gate = "../behavior/javaRdfTraversal.js";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const prefix = prefixes + "@prefix swrl: <http://www.w3.org/2003/11/swrl#>.\n";
const documentIRI = "urn:roles:document";
const range = ":q :f xsd:string; rdfs:range :D; a owl:FunctionalProperty . ";
const rule = (expr, owner = "_:r") =>
  `:v a swrl:Variable . ${owner} a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:argument1 :v; swrl:classPredicate ${expr}]).`;
const chain = "_:i owl:inverseOf :a; owl:propertyChainAxiom (:p :q) .";

async function withReader(route, run) {
  jest.unstable_mockModule(gate, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const {
        OWLManager,
        OWLDataFactory,
        OWLOntologyLoaderConfiguration,
        StringDocumentSource,
      } = await import("../../index.js");
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      async function load(body, options = {}) {
        const source = new StringDocumentSource(prefix + body + "\n", {
          documentIRI,
          format: "turtle",
        });
        const configuration = new OWLOntologyLoaderConfiguration({
          ...java,
          parsingMode: "compatible",
          loadAnnotationAxioms: false,
          ...options,
        });
        if (route === "manager")
          return OWLManager.createOWLOntologyManager(
            java,
          ).loadOntologyFromOntologyDocument(source, configuration);
        const { dataset } = await createTurtleSyntaxAdapter().parse(
          source,
          configuration,
        );
        try {
          const translator = new RdfToOwlTranslator({
            dataFactory: new OWLDataFactory(java),
          });
          return (
            await translator.translate(dataset, { configuration, documentIRI })
          ).ontology;
        } finally {
          dataset.release();
        }
      }
      await run(load, OWLDataFactory);
    });
  } finally {
    jest.unstable_unmockModule(gate);
  }
}

const entity = (kind, local) => ["OWL" + kind, ["IRI", "urn:roles:" + local]];
const property = (name) => entity("ObjectProperty", name);
function expectRole(ontology, role) {
  const axioms = [...ontology.getAxioms()].map((a) => a.toStructuralTuple());
  const q = entity(role + "Property", "q");
  expect(axioms).toContainEqual([
    "OWL" + role + "PropertyRangeAxiom",
    q,
    entity(role === "Object" ? "Class" : "Datatype", "D"),
    [],
  ]);
  expect(axioms).toContainEqual([
    "OWLFunctional" + role + "PropertyAxiom",
    q,
    [],
  ]);
}
for (const route of ["direct", "manager"]) {
  test.each(["intersectionOf", "unionOf"])(
    route + " registers consumed %s members before the range visit",
    (op) =>
      withReader(route, async (load) => {
        const ontology = await load(
          range + rule(`[a owl:Class; owl:${op} (:D :C)]`),
        );
        expectRole(ontology, "Object");
        expect(ontology.getAxiomCount()).toBe(3);
        const [logical] = ontology.getAxiomsByType("SWRLRule");
        expect(logical.body[0].predicate.kind).toBe(
          op === "intersectionOf"
            ? "OWLObjectIntersectionOf"
            : "OWLObjectUnionOf",
        );
      }),
  );
  test(
    route +
      " validation-only and data-list members do not establish class membership",
    () =>
      withReader(route, async (load) => {
        const validated = await load(
          range + rule("[a owl:Class; owl:intersectionOf (:D :C)]", ":r"),
        );
        expectRole(validated, "Data");
        expect([...validated.getAxiomsByType("SWRLRule")][0].body).toEqual([]);
        const data = await load(
          range +
            ":p a owl:DatatypeProperty . :D a rdfs:Datatype . :C a rdfs:Datatype . " +
            rule(
              "[a owl:Restriction; owl:onProperty :p; owl:someValuesFrom [a rdfs:Datatype; owl:intersectionOf (:D :C)]]",
            ),
        );
        expectRole(data, "Data");
        expect(
          [...data.getAxiomsByType("SWRLRule")][0].body[0].predicate.filler
            .kind,
        ).toBe("OWLDataIntersectionOf");
      }),
  );
  test(
    route + " checks the inverse superproperty before the first list cell",
    () =>
      withReader(route, async (load, factory) => {
        await expect(
          load(chain, { maxExpressionDepth: 0, maxRdfListLength: 0 }),
        ).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxExpressionDepth",
          limit: 0,
          observed: 1,
        });
        const inverse = jest.spyOn(factory.prototype, "getOWLObjectInverseOf");
        try {
          await expect(
            load(chain, { maxExpressionDepth: 1, maxRdfListLength: 0 }),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxRdfListLength",
            limit: 0,
            observed: 1,
          });
          expect(inverse).toHaveBeenCalledTimes(1);
        } finally {
          inverse.mockRestore();
        }
        const ontology = await load(chain, {
          maxExpressionDepth: 1,
          maxRdfListLength: 2,
        });
        expect(
          [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
        ).toEqual([
          [
            "OWLSubPropertyChainOfAxiom",
            [property("p"), property("q")],
            ["OWLObjectInverseOf", property("a")],
            [],
          ],
        ]);
      }),
  );
}
