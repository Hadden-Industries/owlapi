import { OWLManager } from "../apibinding/index.js";
import { OWLDocumentFormats } from "../formats/index.js";
import { StringDocumentSource, StringDocumentTarget } from "../io/index.js";
import { OWL2DLProfile } from "../profiles/index.js";
import { ManchesterOWLSyntaxOWLObjectRendererImpl } from "../manchestersyntax/renderer/index.js";
import {
  AddImport,
  IRI,
  OWLOntologyLoaderConfiguration,
  SetOntologyID,
} from "./index.js";

const behaviorProfileId = "java-owlapi-5.5.1";
const createManager = (options) =>
  OWLManager.createOWLOntologyManager({ behaviorProfileId, ...options });
const source = (text, documentIRI) =>
  new StringDocumentSource(text, {
    format: OWLDocumentFormats.FUNCTIONAL,
    documentIRI,
  });

test("Java refreshes a retained import when a current ontology IRI match appears", async () => {
  const manager = createManager({
    documentLoader: {
      authorize: () => true,
      load: () => source("Ontology(<urn:precedence:declared>)"),
    },
  });
  const first = await manager.loadOntologyFromOntologyDocument(
    source(
      "Ontology(<urn:precedence:first> Import(<urn:precedence:document>))",
    ),
  );
  const current = await manager.loadOntologyFromOntologyDocument(
    source(
      "Ontology(<urn:precedence:document>)",
      IRI.create("urn:precedence:alternate-document"),
    ),
  );
  const second = await manager.loadOntologyFromOntologyDocument(
    source(
      "Ontology(<urn:precedence:second> Import(<urn:precedence:document>))",
    ),
  );
  expect(manager.getImportsClosure(second)).toContain(current);
  expect(manager.getImportsClosure(first)).toContain(current);
});

test("Java consults IRI mappers before a raw document alias on first import", async () => {
  const acquisitions = [];
  const manager = createManager({
    iriMappers: [
      {
        getDocumentIRI: (iri) =>
          iri.value === "urn:precedence:import"
            ? IRI.create("urn:precedence:mapped")
            : undefined,
      },
    ],
    documentLoader: {
      authorize: () => true,
      load(iri) {
        acquisitions.push(iri.value);
        return source("Ontology(<urn:precedence:mapped-ontology>)");
      },
    },
  });
  const alias = await manager.loadOntologyFromOntologyDocument(
    source(
      "Ontology(<urn:precedence:alias>)",
      IRI.create("urn:precedence:import"),
    ),
  );
  const root = await manager.loadOntologyFromOntologyDocument(
    source("Ontology(<urn:precedence:root> Import(<urn:precedence:import>))"),
  );
  expect(acquisitions).toEqual(["urn:precedence:mapped"]);
  expect(manager.getImportsClosure(root)).not.toContain(alias);
});

test("Java cache authorization follows retained IDs after an occupied ontology rename", async () => {
  let permitsRenamedOntology = true;
  const authorizedIRIs = [];
  const manager = createManager({
    documentLoader: {
      authorize(iri) {
        authorizedIRIs.push(iri.value);
        return (
          permitsRenamedOntology || iri.value !== "urn:integration:renamed"
        );
      },
      load: (iri) =>
        source(
          iri.value === "urn:integration:parent"
            ? "Ontology(<urn:integration:parent> Import(<urn:integration:occupied>))"
            : iri.value === "urn:integration:renamed"
              ? 'Ontology(<urn:integration:renamed> Annotation(<urn:integration:label> "private"))'
              : "Ontology(<urn:integration:occupied>)",
        ),
    },
  });
  await manager.loadOntologyFromOntologyDocument(
    source(
      "Ontology(<urn:integration:first> Import(<urn:integration:parent>))",
    ),
  );
  await manager.loadOntologyFromOntologyDocument(
    source(
      "Ontology(<urn:integration:second> Import(<urn:integration:renamed>))",
    ),
  );
  const factory = manager.getOWLDataFactory();
  const get = (iri) =>
    manager.getOntology(factory.getOWLOntologyID(IRI.create(iri)));
  const renamed = get("urn:integration:renamed");
  const occupied = get("urn:integration:occupied");
  manager.applyChange(new SetOntologyID(renamed, occupied.getOntologyID()));
  expect(manager.getImportsClosure(get("urn:integration:parent"))).toContain(
    renamed,
  );
  permitsRenamedOntology = false;
  authorizedIRIs.length = 0;
  await expect(
    manager.loadOntologyFromOntologyDocument(
      source(
        "Ontology(<urn:integration:third> Import(<urn:integration:parent>))",
      ),
    ),
  ).rejects.toThrow(/denied/);
  expect(authorizedIRIs).toContain("urn:integration:renamed");
});
test("Java-produced structural values survive mutation, storage, rendering and profile checking", async () => {
  const manager = createManager();
  const factory = manager.getOWLDataFactory();
  const ontology = manager.createOntology();
  const owlClass = factory.getOWLClass(IRI.create("urn:integration:C"));
  const enumeration = factory.getOWLObjectOneOf([]);
  const literal = factory.getOWLLiteral(
    "hello@EN",
    factory.getOWLDatatype(
      IRI.create("http://www.w3.org/1999/02/22-rdf-syntax-ns#PlainLiteral"),
    ),
  );
  manager.addAxiom(ontology, factory.getOWLDeclarationAxiom(owlClass));
  expect(
    manager.addAxiom(
      ontology,
      factory.getOWLSubClassOfAxiom(owlClass, enumeration),
    ),
  ).toBe("SUCCESSFULLY");
  expect(
    manager.addAxiom(
      ontology,
      factory.getOWLAnnotationAssertionAxiom(
        factory.getRDFSLabel(),
        IRI.create("urn:integration:s"),
        literal,
      ),
    ),
  ).toBe("SUCCESSFULLY");
  expect(literal.language).toBe("EN");
  for (const format of [
    OWLDocumentFormats.FUNCTIONAL,
    OWLDocumentFormats.OWL_XML,
    OWLDocumentFormats.TURTLE,
    OWLDocumentFormats.RDF_XML,
  ]) {
    const target = new StringDocumentTarget();
    await expect(
      manager.saveOntology(ontology, format, target),
    ).resolves.toBeUndefined();
  }
  expect(
    new ManchesterOWLSyntaxOWLObjectRendererImpl({ behaviorProfileId }).render(
      enumeration,
    ),
  ).toBe("{}");
  const report = await new OWL2DLProfile({ behaviorProfileId }).checkOntology(
    ontology,
  );
  expect(report.isInProfile()).toBe(false);
  expect(
    report
      .getViolations()
      .some(({ code }) => code === "STRUCTURAL_OBJECT_INVALID"),
  ).toBe(false);
});

test("Java reauthorizes cached imports whose document IRI differs from the ontology IRI", async () => {
  let permitted = true;
  let acquisitions = 0;
  const authorizations = [];
  const manager = createManager({
    documentLoader: {
      authorize(iri) {
        authorizations.push(iri.value);
        return permitted;
      },
      load() {
        acquisitions++;
        return source(
          "Ontology(<urn:integration:declared> Declaration(Class(<urn:integration:Private>)))",
        );
      },
    },
  });
  await manager.loadOntologyFromOntologyDocument(
    source(
      "Ontology(<urn:integration:first> Import(<urn:integration:document>))",
    ),
  );
  permitted = false;
  authorizations.length = 0;
  await expect(
    manager.loadOntologyFromOntologyDocument(
      source(
        "Ontology(<urn:integration:second> Import(<urn:integration:document>))",
      ),
    ),
  ).rejects.toThrow(/denied/);
  expect(authorizations).toEqual(["urn:integration:document"]);
  expect(acquisitions).toBe(1);
});

test.each(["load", "change", "late-registration"])(
  "Java %s resolves multiple versions without a normative ambiguity error",
  async (route) => {
    const manager = createManager();
    const factory = manager.getOWLDataFactory();
    const common = IRI.create("urn:integration:common");
    const declaration = factory.getOWLImportsDeclaration(common);
    let root;
    if (route === "late-registration") {
      root = manager.createOntology();
      manager.applyChange(new AddImport(root, declaration));
    }
    const first = manager.createOntology(
      factory.getOWLOntologyID(common, IRI.create("urn:integration:v1")),
    );
    const second = manager.createOntology(
      factory.getOWLOntologyID(common, IRI.create("urn:integration:v2")),
    );
    if (route === "load")
      root = await manager.loadOntologyFromOntologyDocument(
        source("Ontology(Import(<urn:integration:common>))"),
      );
    else if (route === "change") {
      root = manager.createOntology();
      expect(manager.applyChange(new AddImport(root, declaration))).toBe(
        "SUCCESSFULLY",
      );
    }
    const closure = manager.getImportsClosure(root);
    expect(closure.size).toBe(2);
    expect(closure.has(first) || closure.has(second)).toBe(true);
  },
);

test("Java import lookup prefers an exact unversioned ontology before other versions", async () => {
  const manager = createManager();
  const factory = manager.getOWLDataFactory();
  const common = IRI.create("urn:integration:preferred");
  manager.createOntology(
    factory.getOWLOntologyID(common, IRI.create("urn:integration:version")),
  );
  const unversioned = manager.createOntology(factory.getOWLOntologyID(common));
  const root = await manager.loadOntologyFromOntologyDocument(
    source("Ontology(Import(<urn:integration:preferred>))"),
  );
  expect(manager.getImportsClosure(root)).toEqual(new Set([root, unversioned]));
});

test("Java occupied rename withdraws the displaced document alias", async () => {
  const manager = createManager();
  const factory = manager.getOWLDataFactory();
  const replacement = manager.createOntology(
    factory.getOWLOntologyID(IRI.create("urn:integration:replacement")),
  );
  const displacedDocumentIRI = IRI.create("urn:integration:displaced-document");
  const displaced = await manager.loadOntologyFromOntologyDocument(
    source("Ontology(<urn:integration:displaced>)", displacedDocumentIRI),
  );
  const root = manager.createOntology();
  expect(
    manager.applyChange(
      new SetOntologyID(replacement, displaced.getOntologyID()),
    ),
  ).toBe("SUCCESSFULLY");
  expect(
    manager.applyChange(
      new AddImport(
        root,
        factory.getOWLImportsDeclaration(displacedDocumentIRI),
      ),
    ),
  ).toBe("SUCCESSFULLY");
  expect(manager.getImportsClosure(root)).toEqual(new Set([root]));
});

test("an overridden public configuration getter cannot select a different parser policy", async () => {
  class MislabelledConfiguration extends OWLOntologyLoaderConfiguration {
    getBehaviorProfileId() {
      return "normative-v1";
    }
  }
  const manager = createManager();
  const configuration = new MislabelledConfiguration({ behaviorProfileId });
  await expect(
    manager.loadOntologyFromOntologyDocument(
      "Ontology(SubClassOf(<urn:C> DataSomeValuesFrom(<urn:p> <urn:q> <http://www.w3.org/2001/XMLSchema#string>)))",
      configuration,
    ),
  ).rejects.toThrow();
});

test.each(["java-owlapi-5.5.1", "normative-v1"])(
  "%s reauthorizes externally acquired imports without authorizing in-memory ontologies",
  async (profile) => {
    let permitted = true;
    let acquisitions = 0;
    let authorizations = 0;
    const manager = createManager({
      behaviorProfileId: profile,
      documentLoader: {
        authorize() {
          authorizations++;
          return permitted;
        },
        load() {
          acquisitions++;
          return source(
            "Ontology(<urn:integration:protected> Declaration(Class(<urn:integration:Secret>)))",
          );
        },
      },
    });
    await manager.loadOntologyFromOntologyDocument(
      source(
        "Ontology(<urn:integration:first> Import(<urn:integration:protected>))",
      ),
    );
    permitted = false;
    await expect(
      manager.loadOntologyFromOntologyDocument(
        source(
          "Ontology(<urn:integration:second> Import(<urn:integration:protected>))",
        ),
      ),
    ).rejects.toThrow(/denied/);
    expect(acquisitions).toBe(1);
    expect(authorizations).toBe(2);
    const local = manager.createOntology(
      manager
        .getOWLDataFactory()
        .getOWLOntologyID(IRI.create("urn:integration:local")),
    );
    const localRoot = await manager.loadOntologyFromOntologyDocument(
      source(
        "Ontology(<urn:integration:local-root> Import(<urn:integration:local>))",
      ),
    );
    expect(manager.getImportsClosure(localRoot)).toEqual(
      new Set([localRoot, local]),
    );
    expect(authorizations).toBe(2);
  },
);

test.each(["java-owlapi-5.5.1", "normative-v1"])(
  "%s reauthorizes nested external content when reusing its imported parent",
  async (profile) => {
    let permitsNestedImport = true;
    const manager = createManager({
      behaviorProfileId: profile,
      documentLoader: {
        authorize: (iri) =>
          permitsNestedImport || iri.value !== "urn:integration:nested",
        load: (iri) =>
          source(
            iri.value === "urn:integration:parent"
              ? "Ontology(<urn:integration:parent> Import(<urn:integration:nested>))"
              : "Ontology(<urn:integration:nested> Declaration(Class(<urn:integration:Secret>)))",
          ),
      },
    });
    await manager.loadOntologyFromOntologyDocument(
      source(
        "Ontology(<urn:integration:outer1> Import(<urn:integration:parent>))",
      ),
    );
    permitsNestedImport = false;
    await expect(
      manager.loadOntologyFromOntologyDocument(
        source(
          "Ontology(<urn:integration:outer2> Import(<urn:integration:parent>))",
        ),
      ),
    ).rejects.toThrow(/denied/);
  },
);

test.each(["java-owlapi-5.5.1", "normative-v1"])(
  "%s checks every external member when a loaded alias identifies a managed document",
  async (profile) => {
    const final = IRI.create("urn:catalog:document");
    const checks = [];
    let permitChild = true;
    const manager = createManager({
      behaviorProfileId: profile,
      documentLoader: {
        authorize(iri) {
          checks.push(iri.value);
          return permitChild || iri.value !== "urn:catalog:child";
        },
        load(iri) {
          return iri.value === "urn:catalog:child"
            ? source("Ontology(<urn:catalog:child>)", iri)
            : source(
                "Ontology(<urn:catalog:parent> Import(<urn:catalog:child>))",
                final,
              );
        },
      },
    });
    const parent = await manager.loadOntologyFromOntologyDocument(
      IRI.create("urn:catalog:first"),
    );
    checks.length = 0;
    const included = await manager.loadOntologyFromOntologyDocument(
      source("Ontology(<urn:catalog:accepted> Import(<urn:catalog:alias>))"),
    );
    expect(manager.getImportsClosure(included)).toContain(parent);
    expect(new Set(checks)).toEqual(
      new Set([
        "urn:catalog:alias",
        final.value,
        "urn:catalog:first",
        "urn:catalog:child",
      ]),
    );
    permitChild = false;
    await expect(
      manager.loadOntologyFromOntologyDocument(
        source(
          "Ontology(<urn:catalog:refused> Import(<urn:catalog:second-alias>))",
        ),
      ),
    ).rejects.toMatchObject({ code: "SECURITY_POLICY_VIOLATION" });
    expect(
      manager.getOntology(
        manager
          .getOWLDataFactory()
          .getOWLOntologyID(IRI.create("urn:catalog:refused")),
      ),
    ).toBeUndefined();
  },
);

test("a cached import grant can be canceled while the host is deciding", async () => {
  const started = Promise.withResolvers(),
    grant = Promise.withResolvers();
  const controller = new AbortController();
  const manager = createManager({
    documentLoader: {
      authorize(_iri, options) {
        if (options.purpose === "ontology-import") {
          started.resolve();
          return grant.promise;
        }
        return true;
      },
      load: () => source("Ontology(<urn:catalog:member>)"),
    },
  });
  await manager.loadOntologyFromOntologyDocument(
    IRI.create("urn:catalog:member"),
  );
  const result = manager
    .loadOntologyFromOntologyDocument(
      source("Ontology(<urn:catalog:reader> Import(<urn:catalog:member>))"),
      { signal: controller.signal },
    )
    .catch((error) => error);
  await started.promise;
  controller.abort();
  try {
    expect(
      await Promise.race([
        result,
        new Promise((resolve) => setImmediate(() => resolve("pending"))),
      ]),
    ).toMatchObject({ name: "AbortError" });
  } finally {
    grant.resolve(true);
    await result;
  }
});
