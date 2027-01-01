import { OWLManager } from "../apibinding/index.js";
import { IRI } from "./index.js";
import { OWLDocumentFormats } from "../formats/index.js";
import {
  OWLOntologyStorageError,
  StreamDocumentTarget,
  StringDocumentSource,
  StringDocumentTarget,
} from "../io/index.js";
import { readFileSync } from "node:fs";
import {
  observeStorage,
  storageComparisonCases,
} from "../util/owlapi-reference/comparison-storage.mjs";

test("malformed Java XML takes precedence over an invalid embedded base and retains the emitted prefix", async () => {
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const factory = manager.getOWLDataFactory();
  const ontology = manager.createOntology();
  const lexical = '<r xml:base="urn:bad%">';
  manager.addAxiom(
    ontology,
    factory.getOWLAnnotationAssertionAxiom(
      factory.getRDFSLabel(),
      IRI.create("urn:book"),
      factory.getOWLLiteral(
        lexical,
        IRI.create("http://www.w3.org/1999/02/22-rdf-syntax-ns#XMLLiteral"),
      ),
    ),
  );
  const target = new StringDocumentTarget();
  await expect(
    manager.saveOntology(ontology, OWLDocumentFormats.RDF_XML, target),
  ).rejects.toMatchObject({
    code: "ONTOLOGY_STORAGE_FAILED",
    cause: { code: "XML_PARSE_ERROR" },
  });
  expect(target.toString()).toMatch(/<rdfs:label rdf:parseType="Literal">$/u);
  expect(target.toString()).not.toContain(lexical);
});

const formats = [
  OWLDocumentFormats.FUNCTIONAL,
  OWLDocumentFormats.TURTLE,
  OWLDocumentFormats.RDF_XML,
  OWLDocumentFormats.OWL_XML,
];
const storageFixture = (manager) => {
  const factory = manager.getOWLDataFactory();
  const ontology = manager.createOntology(
    factory.getOWLOntologyID(
      IRI.create("https://storage.example.test/ontology"),
    ),
  );
  manager.addAxiom(
    ontology,
    factory.getOWLAnnotationAssertionAxiom(
      factory.getRDFSLabel(),
      IRI.create("https://storage.example.test/s"),
      factory.getOWLLiteral("label"),
    ),
  );
  manager.addAxiom(
    ontology,
    factory.getOWLDeclarationAxiom(
      factory.getOWLClass(IRI.create("https://storage.example.test/C")),
    ),
  );
  return ontology;
};

test.each([
  [OWLDocumentFormats.TURTLE, "@en-gb"],
  [OWLDocumentFormats.RDF_XML, 'xml:lang="en-gb"'],
  [OWLDocumentFormats.OWL_XML, 'xml:lang="en-GB"'],
])(
  "writes a case-preserving Java model language in %s",
  async (format, spelling) => {
    const options = { behaviorProfileId: "java-owlapi-5.5.1" };
    const manager = OWLManager.createOWLOntologyManager(options);
    const factory = manager.getOWLDataFactory();
    const ontology = storageFixture(manager);
    const datatype = IRI.create(
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString",
    );
    const literal = factory.getOWLLiteral("Catalog entry@en-GB", datatype);
    expect(literal.language).toBe("en-GB");
    manager.addAxiom(
      ontology,
      factory.getOWLAnnotationAssertionAxiom(
        factory.getRDFSLabel(),
        IRI.create("urn:catalog:entry"),
        literal,
      ),
    );
    const decoder = new TextDecoder();
    let text = "";
    await manager.saveOntology(
      ontology,
      format,
      new StreamDocumentTarget(async (bytes) => {
        for await (const chunk of bytes)
          text += decoder.decode(chunk, { stream: true });
        text += decoder.decode();
      }),
    );
    expect(text).toContain(spelling);
    const reopened = await OWLManager.createOWLOntologyManager(
      options,
    ).loadOntologyFromOntologyDocument(
      new StringDocumentSource(text, { format }),
    );
    const annotation = [...reopened.getAxioms()].find(
      ({ subject }) => subject?.value === "urn:catalog:entry",
    );
    expect(annotation?.value).toMatchObject({
      lexicalForm: "Catalog entry",
      language: "en-gb",
    });
    expect(literal.language).toBe("en-GB");
  },
);

test.each([
  ["en--US", "en--US", "en--us"],
  // Lowercasing the Kelvin sign first would turn a non-ASCII source into a valid tag.
  ["{U+212A}a", "Ka", "ka"],
])(
  "Java RDF/XML folds typed %s while Turtle refuses its source spelling",
  async (_label, tag, folded) => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const factory = manager.getOWLDataFactory();
    const ontology = manager.createOntology();
    const literal = factory.getOWLLiteral(
      `label@${tag}`,
      IRI.create("http://www.w3.org/1999/02/22-rdf-syntax-ns#PlainLiteral"),
    );
    expect(literal.language).toBe(tag);
    manager.addAxiom(
      ontology,
      factory.getOWLAnnotationAssertionAxiom(
        factory.getRDFSLabel(),
        IRI.create("urn:catalog:label"),
        literal,
      ),
    );
    const target = new StringDocumentTarget();
    await manager.saveOntology(ontology, OWLDocumentFormats.RDF_XML, target);
    expect(target.toString()).toContain(`xml:lang="${folded}"`);
    await expect(
      manager.saveOntology(ontology, OWLDocumentFormats.TURTLE, target),
    ).rejects.toMatchObject({ reason: "ONTOLOGY_NOT_REPRESENTABLE" });
    expect(literal.language).toBe(tag);
  },
);

describe.each(["normative-v1", "java-owlapi-5.5.1"])(
  "Turtle storer representability in %s",
  (behaviorProfileId) => {
    const format = OWLDocumentFormats.TURTLE;
    const options = { behaviorProfileId };
    const documentIRI = "https://storage.example.test/export/document.ttl";

    test.each(["eN-gB", "version"])(
      "round-trips an absolute Unicode IRI and language tag %s under a real base",
      async (language) => {
        const manager = OWLManager.createOWLOntologyManager(options);
        const factory = manager.getOWLDataFactory();
        const ontology = storageFixture(manager);
        const subject = IRI.create("https://storage.example.test/café/🦉");
        const axiom = factory.getOWLAnnotationAssertionAxiom(
          factory.getRDFSLabel(),
          subject,
          factory.getOWLLiteral("Café 🦉", language),
        );
        manager.addAxiom(ontology, axiom);

        const chunks = [];
        await manager.saveOntology(
          ontology,
          format,
          new StreamDocumentTarget(async (bytes) => {
            for await (const chunk of bytes) chunks.push(chunk);
          }),
        );
        const text = new TextDecoder("utf-8", { fatal: true }).decode(
          Buffer.concat(chunks),
        );
        const fresh = OWLManager.createOWLOntologyManager(options);
        const copied = await fresh.loadOntologyFromOntologyDocument(
          new StringDocumentSource(text, { format, documentIRI }),
        );
        expect(copied.containsAxiom(axiom)).toBe(true);
      },
    );

    test.each([
      ["a relative IRI", "catalog/entry", "en"],
      ["an isolated high surrogate in an IRI", "urn:catalog:\ud800", "en"],
      ["an isolated low surrogate in an IRI", "urn:catalog:\udc00", "en"],
      [
        "a nine-letter primary language subtag",
        "urn:catalog:entry",
        "abcdefghi",
      ],
    ])(
      "refuses %s before publishing any output",
      async (_label, iri, language) => {
        const manager = OWLManager.createOWLOntologyManager(options);
        const factory = manager.getOWLDataFactory();
        const ontology = storageFixture(manager);
        manager.addAxiom(
          ontology,
          factory.getOWLAnnotationAssertionAxiom(
            factory.getRDFSLabel(),
            IRI.create(iri),
            factory.getOWLLiteral("Catalog entry", language),
          ),
        );

        const stringTarget = new StringDocumentTarget();
        let writtenBytes = 0;
        const streamTarget = new StreamDocumentTarget(async (bytes) => {
          for await (const chunk of bytes) writtenBytes += chunk.byteLength;
        });
        const results = await Promise.allSettled([
          manager.saveOntology(ontology, format, stringTarget),
          manager.saveOntology(ontology, format, streamTarget),
        ]);
        expect(results).toEqual(
          Array.from({ length: 2 }, () => ({
            status: "rejected",
            reason: expect.objectContaining({
              code: "ONTOLOGY_STORAGE_FAILED",
              reason: "ONTOLOGY_NOT_REPRESENTABLE",
            }),
          })),
        );
        for (const { reason } of results) {
          expect(reason).toBeInstanceOf(OWLOntologyStorageError);
        }
        expect(stringTarget.toString()).toBe("");
        expect(writtenBytes).toBe(0);
      },
    );
  },
);

test.each(formats)(
  "Java $key ignores unknown output parameters and consumes the string datatype parameter",
  async (format) => {
    const { caseId, definition } = storageComparisonCases().find(
      ({ input }) => input.id === `storage/parameters/${format.key}`,
    );
    const { storage } = await observeStorage(
      { OWLManager, IRI, OWLDocumentFormats, StringDocumentTarget },
      { ...definition, caseId },
    );
    expect(storage).toMatchObject({
      ignoredSame: true,
      forceChanged: true,
      refusedInvalid: true,
    });
    const failed = storage.failurePrefix;
    if (format === OWLDocumentFormats.OWL_XML) {
      expect(failed).toMatch(/^<\?xml version="1.0"\?>\n<Ontology/u);
      expect(failed).toContain("<Declaration>");
      expect(failed).not.toContain("<AnnotationAssertion>");
      expect(failed).not.toContain("</Ontology>");
      const native = JSON.parse(
        readFileSync(
          new URL(
            "../docs/compatibility/profiles/java-owlapi-5.5.1/central-observations.json",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      const line = native.observations
        .find((row) => row.probeId === "ObserveStorageContracts")
        .stdout.split("\n")
        .find((row) =>
          row.startsWith(
            "OWL/XML Syntax:parameter:force xsd:string on literals:not a boolean\t",
          ),
        );
      const prefix = line
        .slice(line.indexOf(", ", line.indexOf(", ") + 2) + 2, -1)
        .replaceAll("\\n", "\n");
      expect(failed).toBe(prefix);
    } else expect(failed).toBe("");
  },
);

test.each([OWLDocumentFormats.RDF_XML, OWLDocumentFormats.OWL_XML])(
  "Java $key uses the ontology owner's writer configuration for a foreign save",
  async (format) => {
    const owner = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const foreign = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const ontology = storageFixture(owner);
    const baseline = new StringDocumentTarget();
    await owner.saveOntology(ontology, format, baseline);
    owner.setOntologyWriterConfiguration(
      owner.getOntologyWriterConfiguration().withIndentSize(2),
    );
    const configured = new StringDocumentTarget();
    await owner.saveOntology(ontology, format, configured);
    expect(configured.toString()).not.toBe(baseline.toString());
    const foreignTarget = new StringDocumentTarget();
    await foreign.saveOntology(ontology, format, foreignTarget);
    expect(foreignTarget.toString()).toBe(configured.toString());
  },
);

test.each(formats)(
  "Java $key writer configuration has the observed renderer effects",
  async (format) => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const ontology = storageFixture(manager);
    const defaults = manager.getOntologyWriterConfiguration();
    const save = async (configuration) => {
      manager.setOntologyWriterConfiguration(configuration);
      const target = new StringDocumentTarget();
      await manager.saveOntology(ontology, format, target);
      const text = target.toString();
      const roundTrip = await OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      }).loadOntologyFromOntologyDocument(
        new StringDocumentSource(text, { format }),
      );
      expect(roundTrip.getAxiomCount()).toBe(ontology.getAxiomCount());
      return text;
    };
    const baseline = await save(defaults);
    const effects = {
      functional: [false, false, false, false, false],
      turtle: [false, false, true, false, false],
      rdfxml: [true, true, true, true, false],
      owlxml: [true, true, false, false, false],
    };
    for (const [index, configuration] of [
      defaults.withIndentSize(2),
      defaults.withIndenting(false),
      defaults.withBannersEnabled(false),
      defaults.withLabelsAsBanner(true),
      defaults.withSaveIdsForAllAnonymousIndividuals(true),
    ].entries())
      expect((await save(configuration)) !== baseline).toBe(
        effects[format.key][index],
      );
  },
);

test.each(formats)(
  "Java $key consumes a malformed datatype parameter at the native ontology phase",
  async (format) => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const ontology = manager.createOntology();
    for (const state of ["empty", "declaration-only"]) {
      if (state === "declaration-only") {
        const factory = manager.getOWLDataFactory();
        manager.addAxiom(
          ontology,
          factory.getOWLDeclarationAxiom(
            factory.getOWLClass(IRI.create("urn:storage:Declared")),
          ),
        );
      }
      await expect(
        manager.saveOntology(
          ontology,
          format.withParameter("force xsd:string on literals", null),
          new StringDocumentTarget(),
        ),
      ).resolves.toBeUndefined();
      const operation = manager.saveOntology(
        ontology,
        format.withParameter("force xsd:string on literals", "not a boolean"),
        new StringDocumentTarget(),
      );
      if (format === OWLDocumentFormats.OWL_XML)
        await expect(operation).resolves.toBeUndefined();
      else await expect(operation).rejects.toThrow();
    }
  },
);

test.each(formats)(
  "Java $key uses the save-IDs preference for a singly referenced anonymous individual",
  async (format) => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const factory = manager.getOWLDataFactory();
    const ontology = manager.createOntology();
    manager.addAxiom(
      ontology,
      factory.getOWLObjectPropertyAssertionAxiom(
        factory.getOWLObjectProperty(IRI.create("urn:storage:p")),
        factory.getOWLNamedIndividual(IRI.create("urn:storage:s")),
        factory.getOWLAnonymousIndividual("single-anonymous"),
      ),
    );
    const output = [];
    for (const saveIds of [false, true]) {
      manager.setOntologyWriterConfiguration(
        manager
          .getOntologyWriterConfiguration()
          .withSaveIdsForAllAnonymousIndividuals(saveIds),
      );
      const target = new StringDocumentTarget();
      await manager.saveOntology(ontology, format, target);
      output.push(target.toString());
    }
    expect(output[0] === output[1]).toBe(
      format === OWLDocumentFormats.FUNCTIONAL ||
        format === OWLDocumentFormats.OWL_XML,
    );
  },
);
describe.each(["java-owlapi-5.5.1", "normative-v1"])(
  "%s storage contract",
  (behaviorProfileId) => {
    test.each(formats)(
      "$key target reuse, foreign save and negative indentation",
      async (format) => {
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId,
        });
        const ontology = await manager.loadOntologyFromOntologyDocument(
          new StringDocumentSource(
            "Ontology(<https://storage.example.test/ontology> Declaration(Class(<https://storage.example.test/C>)))",
            { format: OWLDocumentFormats.FUNCTIONAL },
          ),
        );
        const target = new StringDocumentTarget();
        await manager.saveOntology(ontology, format, target);
        const first = target.toString();
        await manager.saveOntology(ontology, format, target);
        expect(target.toString()).toBe(
          behaviorProfileId === "java-owlapi-5.5.1" ? first + first : first,
        );
        const foreign = OWLManager.createOWLOntologyManager({
          behaviorProfileId,
        });
        if (behaviorProfileId === "java-owlapi-5.5.1") {
          expect(foreign.getOntologyFormat(ontology)).toBeUndefined();
          const foreignTarget = new StringDocumentTarget();
          await foreign.saveOntology(ontology, format, foreignTarget);
          expect(foreignTarget.toString()).toBe(first);
          manager.setOntologyWriterConfiguration(
            manager.getOntologyWriterConfiguration().withIndentSize(-1),
          );
          await expect(
            manager.saveOntology(ontology, format, target),
          ).resolves.toBeUndefined();
        } else {
          await expect(
            foreign.saveOntology(ontology, format, target),
          ).rejects.toThrow(/not managed/);
          expect(target.toString()).toBe(first);
        }
      },
    );
    test.each([OWLDocumentFormats.RDF_XML, OWLDocumentFormats.OWL_XML])(
      "$key XML character admission follows the selected writer contract",
      async (format) => {
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId,
        });
        const ontology = manager.createOntology();
        const target = new StringDocumentTarget();
        await manager.saveOntology(ontology, format, target);
        const initial = target.toString();
        const factory = manager.getOWLDataFactory();
        manager.addAxiom(
          ontology,
          factory.getOWLAnnotationAssertionAxiom(
            factory.getRDFSLabel(),
            IRI.create("urn:storage:s"),
            factory.getOWLLiteral("invalid\u0000xml"),
          ),
        );
        if (behaviorProfileId === "java-owlapi-5.5.1")
          await expect(
            manager.saveOntology(ontology, format, target),
          ).resolves.toBeUndefined();
        else {
          await expect(
            manager.saveOntology(ontology, format, target),
          ).rejects.toThrow();
          expect(target.toString()).toBe(initial);
        }
      },
    );
    test("RDF/XML applies the selected language-tag validation policy", async () => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      });
      const ontology = manager.createOntology();
      const factory = manager.getOWLDataFactory();
      manager.addAxiom(
        ontology,
        factory.getOWLAnnotationAssertionAxiom(
          factory.getRDFSLabel(),
          IRI.create("urn:storage:s"),
          factory.getOWLLiteral("text", "en--US"),
        ),
      );
      const target = new StringDocumentTarget();
      const saving = manager.saveOntology(
        ontology,
        OWLDocumentFormats.RDF_XML,
        target,
      );
      if (behaviorProfileId === "java-owlapi-5.5.1") {
        await saving;
        expect(target.toString()).toContain('xml:lang="en--us"');
      } else {
        await expect(saving).rejects.toMatchObject({
          reason: "ONTOLOGY_NOT_REPRESENTABLE",
        });
      }
    });
    test("RDF/XML's Java XML-literal failure retains the emitted prefix", async () => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      });
      const factory = manager.getOWLDataFactory();
      const ontology = manager.createOntology(
        factory.getOWLOntologyID(
          IRI.create("https://storage.example.test/malformed"),
        ),
      );
      const target = new StringDocumentTarget();
      await manager.saveOntology(
        ontology,
        OWLDocumentFormats.FUNCTIONAL,
        target,
      );
      const initial = target.toString();
      manager.addAxiom(
        ontology,
        factory.getOWLAnnotationAssertionAxiom(
          factory.getRDFSLabel(),
          IRI.create("https://storage.example.test/s"),
          factory.getOWLLiteral(
            "<unclosed>",
            factory.getOWLDatatype(
              IRI.create(
                "http://www.w3.org/1999/02/22-rdf-syntax-ns#XMLLiteral",
              ),
            ),
          ),
        ),
      );
      const saving = manager.saveOntology(
        ontology,
        OWLDocumentFormats.RDF_XML,
        target,
      );
      if (behaviorProfileId === "java-owlapi-5.5.1") {
        await expect(saving).rejects.toThrow();
        expect(
          target.toString().startsWith(initial + '<?xml version="1.0"?>'),
        ).toBe(true);
        expect(target.toString()).toMatch(
          /<rdfs:label rdf:parseType="Literal">$/u,
        );
        expect(target.toString()).not.toContain("<unclosed>");
      } else {
        await expect(saving).resolves.toBeUndefined();
        expect(target.toString()).toContain("&lt;unclosed&gt;");
      }
    });
  },
);
