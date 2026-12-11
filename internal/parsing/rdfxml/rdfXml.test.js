import {
  OWLDocumentFormats,
  OWLOntologyLoaderConfiguration,
  StreamDocumentSource,
  StringDocumentSource,
} from "../../../index.js";
import { OWLManager } from "../../../index.js";
import { IRI, OWLObjectKind } from "../../../model/index.js";

import { detectRdfXml, rdfXmlParserDescriptor } from "./descriptor.js";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const OWL = "http://www.w3.org/2002/07/owl#";

const configuration = (values) => new OWLOntologyLoaderConfiguration(values);
const source = (text, options) => new StringDocumentSource(text, options);

const ontologyDocument = ({
  body = "",
  imports,
  ontologyIRI = "urn:test:ontology",
} = {}) => `
  <rdf:RDF
    xmlns:rdf="${RDF}"
    xmlns:rdfs="${RDFS}"
    xmlns:owl="${OWL}"
    xmlns:ex="urn:test:"
  >
    <owl:Ontology rdf:about="${ontologyIRI}">
      ${imports ? `<owl:imports rdf:resource="${imports}"/>` : ""}
      <rdfs:label xml:lang="en">RDF/XML ontology</rdfs:label>
    </owl:Ontology>
    ${body}
  </rdf:RDF>
`;

describe("RDF/XML parser descriptor", () => {
  it.each([
    {
      expected: "MATCH",
      reasonCode: "RDFXML_RDF_ROOT",
      text: `<rdf:RDF xmlns:rdf="${RDF}"/>`,
    },
    {
      expected: "NO_MATCH",
      reasonCode: "RDFXML_OWLXML_ROOT",
      text: `<Ontology xmlns="${OWL}"/>`,
    },
    {
      expected: "INDETERMINATE",
      reasonCode: "RDFXML_NODE_ROOT_POSSIBLE",
      text: `<owl:Class xmlns:owl="${OWL}" xmlns:rdf="${RDF}" rdf:about="urn:test:A"/>`,
    },
    {
      expected: "NO_MATCH",
      reasonCode: "RDFXML_NOT_XML",
      text: "Ontology(<urn:test:ontology>)",
    },
    {
      expected: "INDETERMINATE",
      reasonCode: "RDFXML_ROOT_INDETERMINATE",
      text: '<?xml version="1.0"?><rdf:RDF',
    },
  ])("returns $expected with $reasonCode", ({ expected, reasonCode, text }) => {
    expect(detectRdfXml(source(text))).toMatchObject({
      reasonCode,
      result: expected,
    });
  });

  it("publishes immutable metadata for the narrow RDF/XML compatible recovery", () => {
    expect(rdfXmlParserDescriptor).toMatchObject({
      format: OWLDocumentFormats.RDF_XML,
      id: "rdf-xml",
      supportsCompatibleRecovery: true,
    });
    expect(Object.isFrozen(rdfXmlParserDescriptor)).toBe(true);
  });
});

describe("RDF/XML manager integration", () => {
  it.each(["strict", "compatible", "preserve"])(
    "admits an unqualified legacy attribute and rejects alias collisions in %s mode",
    async (parsingMode) => {
      const authored = '<owl:Ontology rdf:about="urn:test:ontology"';
      const legacy = '<owl:Ontology about="urn:test:ontology"';
      const text = ontologyDocument();
      const load = (input) =>
        OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
          source(input, { format: OWLDocumentFormats.RDF_XML }),
          { parsingMode },
        );
      const ontology = await load(text.replace(authored, legacy));
      expect(ontology.getOntologyID().ontologyIRI.value).toBe(
        "urn:test:ontology",
      );
      for (const duplicate of [
        authored + ' about="urn:test:other"',
        legacy + ' rdf:about="urn:test:other"',
        legacy + ` xmlns:r="${RDF}a" r:bout="urn:test:other"`,
        `<owl:Ontology xmlns:r="${RDF}a" r:bout="urn:test:other" about="urn:test:ontology"`,
      ]) {
        await expect(
          load(text.replace(authored, duplicate)),
        ).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          parserMessage: expect.stringMatching(/Duplicate RDF\/XML attribute/u),
        });
      }
    },
  );

  it("keeps a generated CR before a skipped attribute in the prepared position", async () => {
    const root = `<r:RDF xmlns:r="${RDF}">`;
    const text = `<!DOCTYPE r:RDF [<!ENTITY entry '<r:Description&#13;owner="a" r:about="urn:s"/>'>]>${root}&entry;</r:RDF>`;
    const result =
      await OWLManager.createOWLOntologyManager().loadOntologyGraphFromOntologyDocument(
        source(text, { format: OWLDocumentFormats.RDF_XML }),
        configuration({ parsingMode: "compatible", sourceLocations: true }),
      );
    expect(result.documents[0].context.diagnostics).toContainEqual(
      expect.objectContaining({
        attribute: "owner",
        line: 2,
        column: 1,
        offset: root.length + "<r:Description\r".length,
      }),
    );
  });

  it.each([
    ["wrapper", "<rdf:RDF", ' ex:catalog="ISO 639"'],
    ["node", "<owl:Ontology", ' owner="Library"'],
    ["property", "<rdfs:label", ' lclang="en"'],
  ])(
    "warns before recovering a stray %s attribute only in explicit compatible mode",
    async (_role, opening, attribute) => {
      const clean = ontologyDocument().replace(
        'xml:lang="en"',
        'xml:lang="fr"',
      );
      const dirty = clean.replace(opening, opening + attribute);
      const name = attribute.trim().split("=")[0];
      const adapterInput = (text, format, bytes) => {
        if (!bytes) return source(text, { format });
        const encoded = new TextEncoder().encode(text);
        return new StreamDocumentSource(
          function* () {
            for (let start = 0; start < encoded.length; start += 7)
              yield encoded.subarray(start, start + 7);
          },
          { format },
        );
      };
      for (const [format, bytes] of [
        [undefined, false],
        [OWLDocumentFormats.RDF_XML, true],
      ]) {
        const load = (text, values) =>
          OWLManager.createOWLOntologyManager().loadOntologyGraphFromOntologyDocument(
            adapterInput(text, format, bytes),
            configuration(values),
          );
        const expected = await load(clean, { parsingMode: "strict" });
        const recovered = await load(dirty, {
          parsingMode: "compatible",
          sourceLocations: !bytes,
          collectWarnings: false,
        });
        expect([...recovered.ontology.getAnnotations()]).toEqual([
          ...expected.ontology.getAnnotations(),
        ]);
        expect([...recovered.ontology.getAnnotations()][0].value.language).toBe(
          "fr",
        );
        expect(expected.documents[0].context.diagnostics).toEqual([]);
        expect(recovered.documents[0].context.diagnostics).toEqual([
          expect.objectContaining({
            code: "RDFXML_STRAY_ATTRIBUTE_SKIPPED",
            severity: "warning",
            attribute: name,
          }),
        ]);
        const [warning] = recovered.documents[0].context.diagnostics;
        if (bytes) {
          for (const field of ["offset", "line", "column"])
            expect(warning).not.toHaveProperty(field);
        } else {
          const offset = dirty.indexOf(attribute) + 1;
          const precedingLines = dirty.slice(0, offset).split(/\r\n|\r|\n/u);
          expect(warning).toMatchObject({
            offset,
            line: precedingLines.length,
            column: precedingLines.at(-1).length + 1,
          });
        }
        for (const parsingMode of ["strict", "preserve"]) {
          await expect(load(dirty, { parsingMode })).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
          });
        }
      }
    },
  );

  it.each([false, true])(
    "only grants recovery to a decoded RDF wrapper (bytes: %s)",
    async (bytes) => {
      const load = (text, maxSniffBytes = text.length) =>
        OWLManager.createOWLOntologyManager().loadOntologyGraphFromOntologyDocument(
          bytes
            ? new StreamDocumentSource(function* () {
                yield new TextEncoder().encode(text);
              })
            : source(text),
          { parsingMode: "compatible", maxSniffBytes },
        );
      const escaped = ontologyDocument()
        .replace(RDF, RDF.replace("#", "&#35;"))
        .replace("<rdfs:label", '<rdfs:label lclang="en"');
      const result = await load(escaped);
      expect(result.documents[0].context.diagnostics).toMatchObject([
        { code: "RDFXML_STRAY_ATTRIBUTE_SKIPPED", attribute: "lclang" },
      ]);
      const unrelated = `<c:RDF xmlns:c="urn:catalog:" c:note=' xmlns:c="${RDF}"' stray="yes"/>`;
      await expect(load(unrelated)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
      });
      await expect(load(escaped, 12)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
      });
    },
  );

  it.each(["strict", "compatible", "preserve"])(
    "ignores an unversioned ITS direction without recovery in %s mode",
    async (parsingMode) => {
      const text = ontologyDocument().replace(
        "<rdf:RDF",
        '<rdf:RDF xmlns:its="http://www.w3.org/2005/11/its" its:dir="ltr"',
      );
      const result =
        await OWLManager.createOWLOntologyManager().loadOntologyGraphFromOntologyDocument(
          text,
          { parsingMode },
        );
      expect(result.documents[0].context.diagnostics).toEqual([]);
      expect([...result.ontology.getAnnotations()][0].value).toMatchObject({
        lexicalForm: "RDF/XML ontology",
        language: "en",
      });
    },
  );

  it("uses only strict grammar when a typed node is found through indeterminate detection", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const node = `<owl:Class xmlns:owl="${OWL}" xmlns:rdf="${RDF}" rdf:about="urn:test:TypedRoot"`;
    const clean = await manager.loadOntologyFromOntologyDocument(node + "/>", {
      parsingMode: "compatible",
    });
    expect([...clean.getClassesInSignature()][0].iri.value).toBe(
      "urn:test:TypedRoot",
    );
    await expect(
      OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        node + ' lclang="en"/>',
        { parsingMode: "compatible" },
      ),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
  });

  it("loads RDF/XML through the default manager and shared RDF translator", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(
        ontologyDocument({
          body: `
            <owl:Class rdf:about="urn:test:A">
              <rdfs:subClassOf rdf:resource="urn:test:B"/>
            </owl:Class>
            <owl:Class rdf:about="urn:test:B"/>
          `,
        }),
        {
          contentType: "application/rdf+xml",
          documentIRI: "https://example.com/ontologies/root.rdf",
          fileName: "root.rdf",
        },
      ),
    );

    expect(ontology.getOntologyID().ontologyIRI.value).toBe(
      "urn:test:ontology",
    );
    expect([...ontology.getAnnotations()][0]).toMatchObject({
      property: { iri: { value: `${RDFS}label` } },
      value: { language: "en", lexicalForm: "RDF/XML ontology" },
    });
    expect(new Set([...ontology.getAxioms()].map(({ kind }) => kind))).toEqual(
      new Set([
        OWLObjectKind.DECLARATION_AXIOM,
        OWLObjectKind.SUBCLASS_OF_AXIOM,
      ]),
    );
    expect(
      [...ontology.getClassesInSignature()].map(({ iri }) => iri.value).sort(),
    ).toEqual(["urn:test:A", "urn:test:B"]);
  });

  it("reports a missing base for unhinted multiline RDF/XML", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const text = `<rdf:RDF xmlns:rdf="${RDF}" xmlns:owl="${OWL}">
      <owl:Class rdf:about="Relative"/>
    </rdf:RDF>`;
    const preserve = configuration({ parsingMode: "preserve" });

    await expect(
      manager.loadOntologyGraphFromOntologyDocument(source(text), preserve),
    ).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      parserMessage: expect.stringMatching(/missing baseIRI/u),
    });

    const { ontology } = await manager.loadOntologyGraphFromOntologyDocument(
      source(text, { documentIRI: "https://example.test/local/document" }),
      preserve,
    );
    expect(manager.getOntologyFormat(ontology).key).toBe("rdfxml");
    expect(
      [...ontology.getClassesInSignature()].map(({ iri }) => iri.value),
    ).toEqual(["https://example.test/local/Relative"]);
  });

  it("accepts an RDF node element as the document root", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontology = await manager.loadOntologyFromOntologyDocument(
      `<owl:Class xmlns:owl="${OWL}" xmlns:rdf="${RDF}" rdf:about="urn:test:TypedRoot"/>`,
    );

    expect(
      [...ontology.getClassesInSignature()].map(({ iri }) => iri.value),
    ).toEqual(["urn:test:TypedRoot"]);
  });

  it("supports explicit RDF/XML selection and an empty anonymous ontology", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontology = await manager.loadOntologyFromOntologyDocument(
      `<rdf:RDF xmlns:rdf="${RDF}"/>`,
      configuration({ format: OWLDocumentFormats.RDF_XML }),
    );

    expect(ontology.getOntologyID().ontologyIRI).toBeUndefined();
    expect(ontology.getOntologyID().versionIRI).toBeUndefined();
    expect(ontology.getAxioms()).toEqual(new Set());
  });

  it("loads and registers an RDF/XML import closure", async () => {
    const importedIRI = IRI.create("urn:test:imported");
    let loadCalls = 0;
    const manager = OWLManager.createOWLOntologyManager({
      documentLoader: {
        load(documentIRI) {
          loadCalls += 1;
          expect(documentIRI).toEqual(importedIRI);
          return ontologyDocument({
            body: `<owl:Class rdf:about="urn:test:ImportedClass"/>`,
            ontologyIRI: importedIRI.value,
          });
        },
      },
    });

    const root = await manager.loadOntologyFromOntologyDocument(
      ontologyDocument({ imports: importedIRI.value }),
    );

    expect(root.getImportsDeclarations()).toHaveProperty("size", 1);
    expect(loadCalls).toBe(1);
    expect(
      manager.getOntology(
        manager.getOWLDataFactory().getOWLOntologyID(importedIRI),
      ),
    ).toBeDefined();
  });

  it("rolls back manager state when RDF/XML parsing fails", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontologyIRI = IRI.create("urn:test:transactional-rdfxml");

    await expect(
      manager.loadOntologyFromOntologyDocument(
        source(
          ontologyDocument({ ontologyIRI: ontologyIRI.value }).replace(
            "</rdf:RDF>",
            "",
          ),
          { fileName: "broken.rdf" },
        ),
      ),
    ).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
    expect(
      manager.getOntology(
        manager.getOWLDataFactory().getOWLOntologyID(ontologyIRI),
      ),
    ).toBeUndefined();
  });
});
