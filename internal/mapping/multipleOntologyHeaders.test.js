import {
  OWLOntologyLoaderConfiguration,
  StreamDocumentSource,
  StringDocumentSource,
} from "../../index.js";
import { OWLManager } from "../../index.js";
import { rdfDataFactory, rdfDatasetFactory } from "../rdfjs/environment.js";
import { RdfToOwlTranslator } from "./rdfToOwlTranslator.js";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const OWL = "http://www.w3.org/2002/07/owl#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";

describe.each(["normative-v1", "java-owlapi-5.5.1"])(
  "%s Turtle header identity",
  (behaviorProfileId) => {
    test.each(["turtle", "trig"])(
      "prefers an embedded match, then the retrieval IRI, in %s",
      async (format) => {
        const documentIRI = "https://example.org/catalog.ttl";
        const base = "https://example.org/terms/";
        for (const matchBase of [false, true]) {
          const label = matchBase ? "base" : "catalog";
          const text = `@base <${base}> .
            @prefix owl: <${OWL}> . @prefix rdfs: <${RDFS}> .
            <urn:x> a owl:Ontology .
            <${documentIRI}> a owl:Ontology; owl:versionIRI <urn:catalog:v1>; rdfs:label "catalog" .
            ${matchBase ? '<> a owl:Ontology; owl:versionIRI <urn:base:v1>; rdfs:label "base" .' : ""}`;
          const metadata = { documentIRI, format };
          for (const source of [
            new StringDocumentSource(text, metadata),
            new StreamDocumentSource(function* () {
              const bytes = new TextEncoder().encode(text);
              for (let offset = 0; offset < bytes.length; offset += 7)
                yield bytes.subarray(offset, offset + 7);
            }, metadata),
          ]) {
            const ontology = await OWLManager.createOWLOntologyManager({
              behaviorProfileId,
            }).loadOntologyFromOntologyDocument(source, {
              parsingMode: "compatible",
            });
            expect(ontology.getOntologyID().ontologyIRI?.value).toBe(
              matchBase ? base : documentIRI,
            );
            expect(ontology.getOntologyID().versionIRI?.value).toBe(
              `urn:${label}:v1`,
            );
            expect(
              [...ontology.getAnnotations()].map(
                ({ value }) => value.lexicalForm,
              ),
            ).toEqual([label]);
          }
        }
      },
    );
    test.each([
      [
        "matches the embedded base ahead of the shortest label",
        '@base <https://example.org/o> . <> a owl:Ontology; rdfs:label "base" . _:x a owl:Ontology .',
        "base",
        "https://example.org/o",
      ],
      [
        "keeps the generated header when the authored label occurs first",
        '_:01 a owl:Ontology; rdfs:label "authored" . [] a owl:Ontology; rdfs:label "generated" .',
        "generated",
        undefined,
      ],
      [
        "keeps the generated header when the generated label occurs first",
        '[] a owl:Ontology; rdfs:label "generated" . _:01 a owl:Ontology; rdfs:label "authored" .',
        "generated",
        undefined,
      ],
    ])("%s", async (_name, body, label, iri) => {
      const text = `@prefix owl: <${OWL}> . @prefix rdfs: <${RDFS}> . ${body}`;
      const metadata = {
        documentIRI: "https://example.org/retrieval",
        format: "turtle",
      };
      for (const source of [
        new StringDocumentSource(text, metadata),
        new StreamDocumentSource(function* () {
          const bytes = new TextEncoder().encode(text);
          for (let offset = 0; offset < bytes.length; offset += 7)
            yield bytes.subarray(offset, offset + 7);
        }, metadata),
      ]) {
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId,
        });
        const ontology = await manager.loadOntologyFromOntologyDocument(
          source,
          { parsingMode: "compatible" },
        );
        expect(ontology.getOntologyID().ontologyIRI?.value).toBe(iri);
        expect(
          [...ontology.getAnnotations()].map(({ value }) => value.lexicalForm),
        ).toEqual([label]);
      }
    });
  },
);

test.each([
  ["x", "https://library.example/source", "anonymous header", undefined],
  [
    "catalog-edition-with-an-authored-label",
    "https://library.example/source",
    "named header",
    "urn:catalog",
  ],
  ["x", "urn:catalog", "named header", "urn:catalog"],
  [null, "https://library.example/source", "anonymous header", undefined],
])(
  "selects compatible RDF headers from document-local spellings in both formats (%#)",
  async (label, documentIRI, annotation, ontologyIRI) => {
    const turtleNode = label === null ? "[]" : `_:${label}`;
    const xmlIdentity = label === null ? "" : `rdf:nodeID="${label}"`;
    const turtle = `
      @prefix owl: <${OWL}> . @prefix rdfs: <${RDFS}> .
      ${turtleNode} rdfs:label "anonymous header"@en; a owl:Ontology .
      <urn:catalog> a owl:Ontology; rdfs:label "named header"@en .
    `;
    const xml = `<rdf:RDF xmlns:rdf="${RDF}" xmlns:owl="${OWL}" xmlns:rdfs="${RDFS}">
      <rdf:Description ${xmlIdentity}>
        <rdfs:label xml:lang="en">anonymous header</rdfs:label>
        <rdf:type rdf:resource="${OWL}Ontology"/>
      </rdf:Description>
      <owl:Ontology rdf:about="urn:catalog"><rdfs:label xml:lang="en">named header</rdfs:label></owl:Ontology>
    </rdf:RDF>`;
    for (const [format, text] of [
      ["turtle", turtle],
      ["rdfxml", xml],
    ]) {
      const metadata = { format, documentIRI };
      for (const source of [
        new StringDocumentSource(text, metadata),
        new StreamDocumentSource(function* () {
          const bytes = new TextEncoder().encode(text);
          for (let offset = 0; offset < bytes.length; offset += 7)
            yield bytes.subarray(offset, offset + 7);
        }, metadata),
      ]) {
        const ontology =
          await OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
            source,
            { parsingMode: "compatible" },
          );
        expect(ontology.getOntologyID().ontologyIRI?.value).toBe(ontologyIRI);
        expect([...ontology.getAnnotations()]).toMatchObject([
          {
            property: { iri: { value: RDFS + "label" } },
            value: { lexicalForm: annotation, language: "en" },
          },
        ]);
      }
    }
  },
);

test("keeps a foreign blank ID that looks scoped as its full authored value", async () => {
  const factory = rdfDataFactory;
  const foreign = factory.blankNode(`doc_${"0".repeat(32)}_a_x`);
  const named = factory.namedNode("urn:catalog");
  const type = factory.namedNode(RDF + "type");
  const ontology = factory.namedNode(OWL + "Ontology");
  const graph = rdfDatasetFactory.dataset([
    factory.quad(foreign, type, ontology),
    factory.quad(named, type, ontology),
  ]);
  const translated = await new RdfToOwlTranslator().translate(graph, {
    configuration: new OWLOntologyLoaderConfiguration({
      parsingMode: "compatible",
    }),
  });
  expect(translated.ontology.getOntologyID().ontologyIRI?.value).toBe(
    named.value,
  );
});

// OWL 2 expects one ontology header per document, so strict mode rejects a
// graph carrying several. Real vocabularies violate this: protege-dc.owl
// declares both itself and the Dublin Core elements vocabulary, and prov.owl
// merges fifteen PROV modules into one document.
//
// Compatible mode selects one deterministically. It prefers the ontology whose
// IRI is the document's own, because that is the ontology the document *is*
// rather than one it merely describes.
const document = (headers) => `
  <rdf:RDF xmlns:rdf="${RDF}" xmlns:owl="${OWL}">
    ${headers.map((about) => `<owl:Ontology rdf:about="${about}"/>`).join("\n")}
    <owl:Class rdf:about="http://example.org/other/Thing"/>
  </rdf:RDF>
`;

const load = (headers, parsingMode) =>
  OWLManager.createOWLOntologyManager().loadOntologyGraphFromOntologyDocument(
    new StringDocumentSource(document(headers), {
      contentType: "application/rdf+xml",
      documentIRI: "http://example.org/self.rdf",
      fileName: "self.rdf",
    }),
    new OWLOntologyLoaderConfiguration({ parsingMode }),
  );

// RFC 3986 section 5.1 ranks a base embedded in the content above the URI the
// document was retrieved from. `protege-dc.owl` relies on exactly that: it sets
// `xml:base` to its own IRI and writes `rdf:about=""` for its own header, so the
// header that *is* the document is only recognisable once the embedded base
// outranks the retrieval IRI. Selecting on the retrieval IRI alone falls through
// to the tie-break and picks the Dublin Core vocabulary the document merely
// describes.
const documentWithBase = (base, headers) => `
  <rdf:RDF xmlns:rdf="${RDF}" xmlns:owl="${OWL}" xml:base="${base}">
    ${headers.map((about) => `<owl:Ontology rdf:about="${about}"/>`).join("\n")}
    <owl:Class rdf:about="http://example.org/other/Thing"/>
  </rdf:RDF>
`;

const loadWithBase = (base, headers) =>
  OWLManager.createOWLOntologyManager().loadOntologyGraphFromOntologyDocument(
    new StringDocumentSource(documentWithBase(base, headers), {
      contentType: "application/rdf+xml",
      documentIRI: "http://retrieval.example/elsewhere.rdf",
      fileName: "elsewhere.rdf",
    }),
    new OWLOntologyLoaderConfiguration({ parsingMode: "compatible" }),
  );

describe("embedded base and ontology identity", () => {
  it("prefers the header naming the embedded base over the retrieval IRI", async () => {
    const { ontology } = await loadWithBase(
      "http://example.org/self/document.owl",
      ["", "http://a.example/"],
    );

    expect(ontology.getOntologyID().ontologyIRI?.value).toBe(
      "http://example.org/self/document.owl",
    );
  });
});

describe("multiple OWL ontology headers", () => {
  it("rejects the document in strict mode", async () => {
    await expect(
      load(
        ["http://example.org/self.rdf", "http://example.org/other/"],
        "strict",
      ),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
  });

  it("prefers the header whose IRI is the document itself", async () => {
    const { documents, ontology } = await load(
      ["http://example.org/other/", "http://example.org/self.rdf"],
      "compatible",
    );

    expect(ontology.getOntologyID().ontologyIRI?.value).toBe(
      "http://example.org/self.rdf",
    );
    expect(documents[0].context.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "RDF_MULTIPLE_ONTOLOGY_HEADERS",
        severity: "warning",
      }),
    );
  });

  // When no header is the document itself there is no fact about which ontology
  // the document "is", so the choice is arbitrary and must at least be a
  // function of the ontology. Document order is not: RDF is an unordered graph,
  // and the same ontology may serialise its type triples in any order.
  //
  // The shortest IRI wins because authors give the core vocabulary the shortest
  // name and extend it with suffixes for modules - `prov#` against
  // `prov-dictionary#`. Code-point comparison breaks ties, deliberately not
  // `localeCompare`, which weights `#` and `-` as punctuation and would reverse
  // exactly that case.
  it("prefers the shortest ontology IRI when none is the document", async () => {
    const { ontology } = await load(
      ["http://example.org/alpha-extension/", "http://example.org/alpha/"],
      "compatible",
    );

    expect(ontology.getOntologyID().ontologyIRI?.value).toBe(
      "http://example.org/alpha/",
    );
  });

  it("breaks a length tie by code point rather than collation", async () => {
    const { ontology } = await load(
      ["http://example.org/aaa/", "http://example.org/AAA/"],
      "compatible",
    );

    expect(ontology.getOntologyID().ontologyIRI?.value).toBe(
      "http://example.org/AAA/",
    );
  });

  it("names every discarded candidate in the diagnostic", async () => {
    const { documents } = await load(
      ["http://example.org/alpha-extension/", "http://example.org/alpha/"],
      "compatible",
    );

    expect(documents[0].context.diagnostics).toContainEqual(
      expect.objectContaining({
        candidateOntologyIRIs: [
          "http://example.org/alpha-extension/",
          "http://example.org/alpha/",
        ],
        code: "RDF_MULTIPLE_ONTOLOGY_HEADERS",
      }),
    );
  });
});
