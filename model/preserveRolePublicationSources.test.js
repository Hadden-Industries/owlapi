/** Public preserve-mode controls for independent duplicate families and imported transfers. */
import {
  IRI,
  OWLManager,
  StreamDocumentSource,
  StringDocumentSource,
} from "../index.js";
import {
  declarations,
  prefixes,
  roleRefusal,
} from "../test/fixtures/preserveRoles.js";

const factory = OWLManager.createOWLOntologyManager().getOWLDataFactory();
const owl = "http://www.w3.org/2002/07/owl#";
const xsd = "http://www.w3.org/2001/XMLSchema#";
const iri = (name) =>
  IRI.create(
    name.startsWith("owl:")
      ? owl + name.slice(4)
      : name === "xsd:string"
        ? xsd + "string"
        : "urn:roles:" + name,
  );
const cls = (name) => factory.getOWLClass(iri(name));
const datatype = (name) => factory.getOWLDatatype(iri(name));
const op = (name) => factory.getOWLObjectProperty(iri(name));
const dp = (name) => factory.getOWLDataProperty(iri(name));
const individual = (name) => factory.getOWLNamedIndividual(iri(name));
const declare = (entity) => factory.getOWLDeclarationAxiom(entity);
const keys = (axioms) => [...axioms].map((a) => a.structuralKey()).sort();

function source(text, stream, format = "turtle", name) {
  const options = { format };
  if (name) options.documentIRI = IRI.create("urn:doc:" + name);
  if (!stream) return new StringDocumentSource(text, options);
  return new StreamDocumentSource(function* () {
    const bytes = new TextEncoder().encode(text);
    for (let i = 0; i < bytes.length; i += 7) yield bytes.subarray(i, i + 7);
  }, options);
}

const term = (name) => (name.includes(":") ? name : ":" + name);
function restrictions(rows, format, declareI) {
  if (format === "rdfxml") {
    const body = rows.map(
      ([name, f]) =>
        `<rdf:Description rdf:about="${iri(name).value}"><rdfs:subClassOf><owl:Restriction><owl:onProperty rdf:resource="urn:roles:p"/><owl:someValuesFrom rdf:resource="${iri(f).value}"/></owl:Restriction></rdfs:subClassOf></rdf:Description>`,
    );
    if (declareI) body.unshift('<owl:Class rdf:about="urn:roles:i"/>');
    return `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:owl="${owl}" xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#">${body.join("\n")}</rdf:RDF>`;
  }
  return [
    prefixes,
    declareI ? ":i a owl:Class ." : "",
    ...rows.map(
      ([name, f]) =>
        `:${name} rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom ${term(f)} ] .`,
    ),
  ].join("\n");
}

const families = ["turtle", "rdfxml"].flatMap((format) => [
  ["P2", format, "i", "a", ["C0", "C1", "C2", "C3"]],
  ["E1", format, "owl:Thing", "u", ["A1", "A2", "A3", "A4"]],
  ["C2", format, "xsd:string", "a", ["X0", "Y0", "X1", "Y1"]],
]);

const vocabulary = [
  declare(op("owl:onProperty")),
  declare(op("owl:someValuesFrom")),
];
const header = [...vocabulary, declare(cls("i")), declare(datatype("j"))];
const use = ([id, p, f]) =>
  `:${id} owl:onProperty :${p}; owl:someValuesFrom ${term(f)} .`;
const assertions = ([id, p, f]) => [
  factory.getOWLObjectPropertyAssertionAxiom(
    op("owl:onProperty"),
    individual(id),
    individual(p),
  ),
  factory.getOWLObjectPropertyAssertionAxiom(
    op("owl:someValuesFrom"),
    individual(id),
    individual(f),
  ),
];
const functional = (p, role) =>
  role === "data"
    ? factory.getOWLFunctionalDataPropertyAxiom(dp(p))
    : factory.getOWLFunctionalObjectPropertyAxiom(op(p));

// The Java profile reads the imported signature without the derived filler.
// The normative profile and inline controls must retain the F2 transfer over F1.
const transfers = [
  {
    name: "P5",
    supplier: ["l1", "r", "a"],
    reader: ["s2", "w", "a"],
    direct: ["s0", "q", "xsd:string"],
    local: ["s1", "q", "a"],
    imported: "object",
    fallback: "data",
  },
  {
    name: "E5",
    supplier: ["genleaft1", "r", "s"],
    reader: ["genroott0", "t", "s"],
    direct: ["genroott2", "y", "j"],
    local: ["genroott1", "y", "s"],
    imported: "object",
    fallback: "data",
  },
  {
    name: "C5",
    supplier: ["srs", "r", "s"],
    reader: ["sts", "t", "s"],
    direct: ["syi", "y", "i"],
    local: ["sys", "y", "s"],
    imported: "data",
    fallback: "object",
  },
];

async function checkTransfer(
  fixture,
  mode,
  behaviorProfileId,
  stream,
  reversed,
) {
  const { name, supplier, reader, direct, local, imported, fallback } = fixture;
  const inline = mode === "inline";
  const p = reader[1];
  const uses = (
    name === "E5" ? [reader, local, direct] : [direct, local, reader]
  ).filter((row) => mode !== "without local" || row !== local);
  const leafUses = mode === "without supplier" ? [] : [supplier];
  const order = (rows) => (reversed ? rows.toReversed() : rows);
  const leafRows = order([
    imported === "data"
      ? ":r a owl:DatatypeProperty ."
      : ":r a owl:ObjectProperty .",
    ...leafUses.map(use),
  ]);
  const rootRows = order([
    ...uses.map(use),
    `:${p} a owl:FunctionalProperty .`,
  ]);
  const leafHeader =
    name === "E5" ? declarations.split(":i a owl:Class")[0] : declarations;
  const leaf = [
    prefixes,
    ":leaf a owl:Ontology .",
    leafHeader,
    ...leafRows,
  ].join("\n");
  const root = [
    prefixes,
    ...(inline ? [] : [":root a owl:Ontology; owl:imports :leaf ."]),
    declarations,
    ...(inline ? leafRows : []),
    ...rootRows,
  ].join("\n");
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId,
    documentLoader: {
      authorize(request) {
        return ["urn:roles:leaf", "urn:doc:leaf"].includes(request.value);
      },
      load(request) {
        expect(request.value).toBe("urn:roles:leaf");
        return source(leaf, stream, "turtle", "leaf");
      },
    },
  });
  const load = manager.loadOntologyGraphFromOntologyDocument(
    source(root, stream, "turtle", inline ? undefined : "root"),
    {
      parsingMode: "preserve",
      remoteImports: true,
      missingImportHandling: "throw",
    },
  );
  const signatureOnly = !inline && behaviorProfileId === "java-owlapi-5.5.1";
  if (signatureOnly && mode === "without local") {
    expect(await load.then(() => undefined, roleRefusal)).toStrictEqual({
      name: "OWLSyntaxError",
      message: "The RDF statement does not identify one OWL property role",
      code: "OWL_SYNTAX_ERROR",
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
      properties: [iri(p).value],
      propertyCategories: ["data", "object"],
    });
    return;
  }
  const { ontology } = await load;
  const expectedRole =
    signatureOnly || mode === "without supplier" ? fallback : imported;
  const additions = [
    declare(imported === "data" ? dp("r") : op("r")),
    ...leafUses.flatMap(assertions),
  ];
  expect(keys(ontology.getAxioms())).toEqual(
    keys([
      ...header,
      ...uses.flatMap(assertions),
      functional(p, expectedRole),
      ...(inline ? additions : []),
    ]),
  );
  if (!inline) {
    const member = manager.getOntology(factory.getOWLOntologyID(iri("leaf")));
    expect(keys(member.getAxioms())).toEqual(
      keys([...(name === "E5" ? vocabulary : header), ...additions]),
    );
  }
}

describe.each(["normative-v1", "java-owlapi-5.5.1"])(
  "%s",
  (behaviorProfileId) => {
    describe.each([false, true])("seven-byte stream %s", (stream) => {
      describe.each(families)("%s %s", (name, format, seed, other, names) => {
        test.each(["0123", "3210", "012", "013", "023", "123"])(
          "independent p pairs %s",
          async (order) => {
            const rows = Array.from(order, (k) => [
              names[k],
              Number(k) < 2 ? seed : other,
            ]);
            const text = restrictions(rows, format, name === "P2");
            const manager = OWLManager.createOWLOntologyManager({
              behaviorProfileId,
            });
            const ontology = await manager.loadOntologyFromOntologyDocument(
              source(text, stream, format),
              { parsingMode: "preserve" },
            );
            const expected = rows.map(([subject, f]) =>
              factory.getOWLSubClassOfAxiom(
                cls(subject),
                name === "C2"
                  ? factory.getOWLDataSomeValuesFrom([dp("p")], datatype(f))
                  : factory.getOWLObjectSomeValuesFrom(op("p"), cls(f)),
              ),
            );
            if (name === "P2") expected.push(declare(cls("i")));
            expect(keys(ontology.getAxioms())).toEqual(keys(expected));
          },
        );
      });
      describe.each(transfers)("$name", (fixture) => {
        test.each([
          ["split", false],
          ["split", true],
          ["inline", false],
          ["inline", true],
          ["without supplier", false],
          ["without local", false],
        ])("%s reversed %s", (mode, reversed) =>
          checkTransfer(fixture, mode, behaviorProfileId, stream, reversed),
        );
      });
    });
  },
);
