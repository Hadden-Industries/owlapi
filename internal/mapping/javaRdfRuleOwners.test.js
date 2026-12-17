import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
const seam = "../behavior/javaRdfTraversal.js";
const prefix =
  prefixes +
  "@prefix swrl: <http://www.w3.org/2003/11/swrl#>.\n@prefix daml: <http://www.daml.org/2001/03/daml+oil#>.\n";
const nested =
  '_:a a swrl:Imp; rdfs:label "hi" . [] a owl:Annotation; owl:annotatedSource _:a; owl:annotatedProperty rdfs:label; owl:annotatedTarget "hi"; rdfs:label "nested" .';
const crossing =
  ":v a swrl:Variable. :a a swrl:ClassAtom; swrl:classPredicate :C; swrl:argument1 :v. :r a swrl:Imp; swrl:body [rdf:first :a; rdf:rest _:end]. _:s a swrl:Imp; swrl:body [rdf:first :a; rdf:rest _:end]. _:end rdf:first :a; rdf:rest rdf:nil .";

const unsupported = "UNSUPPORTED_CONSTRUCT";
const tail = "OWL_SYNTAX_ERROR";
const argument = ':r a swrl:Imp; swrl:argument1 "v".';

test.each([
  [
    "nested across visitors",
    ":q a swrl:Imp . " + nested,
    unsupported,
    "turtle",
  ],
  ["nested single visitor", nested, unsupported, "turtle"],
  ["overlap across visitors", crossing, tail, "turtle"],
  ["overlap single visitor", crossing.replace(":r a", "_:r a"), tail, "turtle"],
  [
    "separate tails",
    crossing.replace(
      "rdf:rest _:end",
      "rdf:rest [rdf:first :a; rdf:rest rdf:nil]",
    ),
    null,
    "turtle",
  ],
  [
    "same complete list across visitors",
    ":v a swrl:Variable. :a a swrl:ClassAtom; swrl:classPredicate :C; swrl:argument1 :v. :r a swrl:Imp; swrl:body _:end. _:s a swrl:Imp; swrl:body _:end. _:end rdf:first :a; rdf:rest rdf:nil .",
    null,
    "turtle",
  ],
  ["redirected structural literal", argument, unsupported, "auto"],
  ["blank structural literal", "_" + argument, unsupported, "auto"],
  [
    "redirected ordinary label",
    argument.replace("swrl:argument1", "rdfs:label"),
    null,
    "auto",
  ],
])("rule ownership: %s", async (_name, body, code, format) => {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLManager, StringDocumentSource } =
        await import("../../index.js");
      for (const collectWarnings of [false, true]) {
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId: "java-owlapi-5.5.1",
        });
        const source = new StringDocumentSource(prefix + body + "\n", {
          documentIRI: "urn:roles:document",
          ...(format === "auto" ? {} : { format }),
        });
        const result = manager.loadOntologyGraphFromOntologyDocument(source, {
          parsingMode: "compatible",
          collectWarnings,
          loadAnnotationAxioms: false,
        });
        if (code) {
          const message =
            code === tail
              ? "Shared or crossed RDF list tails are not allowed"
              : "Unsupported SWRL rule member: " +
                (format === "auto"
                  ? "http://www.w3.org/2003/11/swrl#argument1"
                  : "http://www.w3.org/2000/01/rdf-schema#label");
          await expect(result).rejects.toMatchObject({ code, message });
        } else {
          const { ontology } = await result;
          const rules = [...ontology.getAxiomsByType("SWRLRule")];
          if (format === "auto")
            expect(rules.map((r) => r.toStructuralTuple())).toEqual([
              [
                "SWRLRule",
                [],
                [],
                [
                  [
                    "OWLAnnotation",
                    [
                      "OWLAnnotationProperty",
                      ["IRI", "http://www.w3.org/2000/01/rdf-schema#label"],
                    ],
                    [
                      "OWLLiteral",
                      "v",
                      "",
                      [
                        "OWLDatatype",
                        ["IRI", "http://www.w3.org/2001/XMLSchema#string"],
                      ],
                    ],
                    [],
                  ],
                ],
              ],
            ]);
          else expect(rules.some((rule) => rule.body.length > 0)).toBe(true);
        }
      }
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
});

const uses = [
  ['rdfs:label "hi"', null],
  ['owl:hasValue "hi"', "OWLDataHasValue"],
  ["owl:hasSelf true", "OWLObjectHasSelf"],
  ['owl:minCardinality "1"^^xsd:nonNegativeInteger', "OWLObjectMinCardinality"],
  ['owl:hasValue "hi"', "validation only"],
];
test.each(uses)("%s literal visit order (%s)", async (field, kind) => {
  jest.unstable_mockModule(seam, () => ({
    javaTraversalEnabled: () => true,
  }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLManager, StringDocumentSource } =
        await import("../../index.js");
      const { JavaRdfPending } = await import("./javaRdfPending.js");
      const validation = kind === "validation only";
      const visits = [];
      const read = JavaRdfPending.prototype.literals;
      const spy = jest
        .spyOn(JavaRdfPending.prototype, "literals")
        .mockImplementation(function* (interval, owner) {
          const pass = [];
          if (!owner) visits.push(pass);
          for (const event of read.call(this, interval, owner)) {
            if (event && !owner)
              pass.push(
                event.subject.term.termType === "BlankNode"
                  ? "_:a"
                  : event.subject.term.value,
              );
            yield event;
          }
        });
      try {
        const ids = [
          "c1551",
          "c1573",
          "c1595",
          "c1650",
          "c1672",
          "c1694",
          "c1771",
          "_:a",
          "c1793",
          "c1870",
        ];
        const text =
          prefix +
          (kind === "OWLObjectMinCardinality"
            ? ":p a owl:ObjectProperty .\n"
            : "") +
          (kind
            ? "_:a a owl:Restriction; owl:onProperty :p .\n"
            : "_:a a swrl:Imp .\n") +
          ids
            .map((s) =>
              s === "_:a"
                ? "_:a " + field + " ."
                : ":" + s + ' rdfs:label "hi" .',
            )
            .join("\n") +
          (kind
            ? `\n:v a swrl:Variable. ${validation ? ":r" : "_:r"} a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate _:a; swrl:argument1 :v]).`
            : "");
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId: "java-owlapi-5.5.1",
        });
        const ontology = await manager.loadOntologyFromOntologyDocument(
          new StringDocumentSource(text, { format: "turtle" }),
        );
        const [rule] = ontology.getAxiomsByType("SWRLRule");
        if (validation) expect(rule.body).toEqual([]);
        else if (kind) expect(rule.body[0].predicate.kind).toBe(kind);
        else expect(rule.annotations).toHaveLength(1);
        // A destructive first-literal read leaves the empty subject in
        // the JDK bucket. Validation alone leaves its operand visible too.
        const order = [
          "c1870",
          "c1793",
          "c1771",
          "c1694",
          "c1672",
          "c1650",
          "c1595",
          "c1573",
          "c1551",
        ].map((s) => "urn:roles:" + s);
        if (validation) order.splice(2, 0, "_:a");
        expect(visits[0]).toEqual(order);
        if (!validation) expect(visits.slice(1).flat()).toEqual([]);
      } finally {
        spy.mockRestore();
      }
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
});
