import { OWLManager } from "../apibinding/index.js";
import { IRI } from "./index.js";
import { OWL2DLProfile } from "../profiles/index.js";
import { OWLDocumentFormats } from "../formats/index.js";
import { StringDocumentSource } from "../io/index.js";
import { readLiteralFactoryRows } from "../util/owlapi-reference/comparison-literal-construction.mjs";
const decode = (text) => Buffer.from(text, "base64").toString("utf8");
const factory = OWLManager.createOWLOntologyManager({
  behaviorProfileId: "java-owlapi-5.5.1",
}).getOWLDataFactory();
const normativeFactory =
  OWLManager.createOWLOntologyManager().getOWLDataFactory();
const { literalRows, languageRows } = readLiteralFactoryRows();

const xmlLabel = (value) => value.replace("\uFFFE", "{U+FFFE}");

test.each(
  [
    ["rdf:PlainLiteral", "café@catalog\t\n\r\u{10000}@en", true],
    ["rdf:PlainLiteral", "catalog\u000B@en", false],
    ["rdf:PlainLiteral", "catalog\uFFFE@", false],
    ["xsd:string", "café@catalog\t\n\r\u{10000}", true],
    ["xsd:string", "catalog\u000B", false],
    ["xsd:string", "catalog\uFFFE", false],
  ].map(([type, lexical, admitted]) => [
    type,
    xmlLabel(lexical),
    lexical,
    admitted,
  ]),
)(
  "checks XML characters in %s literal %j",
  async (type, _label, lexical, admitted) => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontology = manager.createOntology();
    const data = manager.getOWLDataFactory();
    const iri =
      type === "rdf:PlainLiteral"
        ? "http://www.w3.org/1999/02/22-rdf-syntax-ns#PlainLiteral"
        : "http://www.w3.org/2001/XMLSchema#string";
    manager.addAxiom(
      ontology,
      data.getOWLAnnotationAssertionAxiom(
        data.getRDFSLabel(),
        IRI.create("urn:example:catalog"),
        data.getOWLLiteral(lexical, data.getOWLDatatype(IRI.create(iri))),
      ),
    );
    const report = await new OWL2DLProfile().checkOntology(ontology);
    expect(report.isInProfile()).toBe(admitted);
    if (!admitted)
      expect(report.getViolations()).toContainEqual(
        expect.objectContaining({ code: "LITERAL_XML_CHARACTER" }),
      );
  },
);

test("the independent factory observation covers lexical, datatype, language and numeric boundaries", () => {
  expect(literalRows).toHaveLength(8 * 52 + 256);
  expect(languageRows).toHaveLength(6);
});

test.each(
  ["café", "catalog\u000B", "catalog\uFFFE"].map((value) => [
    xmlLabel(value),
    value,
  ]),
)(
  "checks the same XML character repertoire in both Functional literal spellings for %j",
  async (_label, value) => {
    const admitted = value === "café";
    for (const literal of [
      `"${value}"@en`,
      `"${value}@en"^^<http://www.w3.org/1999/02/22-rdf-syntax-ns#PlainLiteral>`,
    ]) {
      const manager = OWLManager.createOWLOntologyManager();
      const ontology = await manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(
          `Ontology(AnnotationAssertion(<http://www.w3.org/2000/01/rdf-schema#label> <urn:book> ${literal}))`,
          {
            format: OWLDocumentFormats.FUNCTIONAL,
          },
        ),
      );
      const report = await new OWL2DLProfile().checkOntology(ontology);
      expect(report.isInProfile()).toBe(admitted);
      expect(report.getViolations().map(({ code }) => code)).toEqual(
        admitted ? [] : ["LITERAL_XML_CHARACTER"],
      );
    }
  },
);

test.each(literalRows)(
  "Java factory observable literal: %s / %s",
  (datatypeIRI, input, lexical, resultDatatypeIRI, language) => {
    const literal = factory.getOWLLiteral(
      decode(input),
      factory.getOWLDatatype(IRI.create(datatypeIRI)),
    );
    expect({
      lexicalForm: literal.lexicalForm,
      datatypeIRI: literal.datatype.iri.value,
      language: literal.language,
    }).toEqual({
      lexicalForm: decode(lexical),
      datatypeIRI: resultDatatypeIRI,
      language: decode(language),
    });
    expect(
      normativeFactory.getOWLLiteral(
        decode(input),
        normativeFactory.getOWLDatatype(IRI.create(datatypeIRI)),
      ).lexicalForm,
    ).toBe(decode(input));
  },
);

test.each(languageRows)(
  "Java language overload: %s",
  (inputLanguage, lexical, datatypeIRI, language) => {
    const literal = factory.getOWLLiteral("hello", decode(inputLanguage));
    expect({
      lexicalForm: literal.lexicalForm,
      datatypeIRI: literal.datatype.iri.value,
      language: literal.language,
    }).toEqual({
      lexicalForm: decode(lexical),
      datatypeIRI,
      language: decode(language),
    });
  },
);
