import { jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import {
  OWLOntologyManager,
  OWLOntologyWriterConfiguration,
  IRI,
  AddOntologyAnnotation,
  OWLStructuralObject,
} from "../../model/index.js";
import { readOntologySnapshot } from "../../model/owlOntology.js";
import { readOntologyWriterConfiguration } from "../../model/owlOntologyWriterConfiguration.js";
import { OWLDocumentFormats } from "../../formats/index.js";
import {
  StringDocumentSource,
  StringDocumentTarget,
  StreamDocumentTarget,
  OWLOntologyStorageError,
  OWLStorerNotFoundError,
} from "../../io/index.js";
import { replaceStringDocumentTargetText } from "../../io/stringDocumentTarget.js";
import { compareOntologies } from "../model/ontologyStructuralIsomorphism.js";
import { defaultDocumentStoragePolicy } from "../behavior/ontologyBehaviorContext.js";
import { owlXmlStorer } from "./owlxml/owlXmlStorer.js";

const source = readFileSync(
  new URL(
    "../../util/owlapi-reference/fixtures/storage/functional-all-kinds.ofn",
    import.meta.url,
  ),
  "utf8",
);

test.each(["java-writer", "normative"])(
  "OWL/XML %s preserves escaped Unicode and exact output byte limits",
  (presentation) => {
    const manager = new OWLOntologyManager();
    const factory = manager.getOWLDataFactory();
    const ontology = manager.createOntology();
    manager.addAxiom(
      ontology,
      factory.getOWLAnnotationAssertionAxiom(
        factory.getRDFSLabel(),
        IRI.create("urn:xml:byte-limit"),
        factory.getOWLLiteral("<>&\r\n\téΩ😀"),
      ),
    );
    const snapshot = readOntologySnapshot(ontology);
    const writer = readOntologyWriterConfiguration(
      new OWLOntologyWriterConfiguration(),
    );
    const policy = {
      ...defaultDocumentStoragePolicy,
      owlXmlPresentation: presentation,
    };
    const render = (maxOutputBytes) =>
      owlXmlStorer.render(snapshot, OWLDocumentFormats.OWL_XML, writer, {
        ...policy,
        maxOutputBytes,
      });
    const text = render(Infinity);
    expect(text).toContain("&lt;&gt;&amp;&#13;");
    expect(text).toContain("éΩ😀");
    const bytes = new TextEncoder().encode(text).length;
    expect(bytes).toBeGreaterThan(text.length);
    expect(render(bytes)).toBe(text);
    expect(() => render(bytes - 1)).toThrow(
      expect.objectContaining({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "outputBytes",
        limit: bytes - 1,
      }),
    );
  },
);

test.each(["render", "renderBytes"])(
  "OWL/XML %s charges each emitted IRI once",
  (method) => {
    const manager = new OWLOntologyManager(),
      f = manager.getOWLDataFactory();
    const name = "urn:example:" + "vocabulary".repeat(32);
    const version = name + ":v1",
      cls = name + ":é&b";
    const ontology = manager.createOntology(
      f.getOWLOntologyID(IRI.create(name), IRI.create(version)),
    );
    manager.addAxiom(
      ontology,
      f.getOWLDeclarationAxiom(f.getOWLClass(IRI.create(cls))),
    );
    const expected =
      '<?xml version="1.0" encoding="UTF-8"?>\n<Ontology ontologyIRI="' +
      name +
      '" versionIRI="' +
      version +
      '" xmlns="http://www.w3.org/2002/07/owl#"><Declaration><Class IRI="' +
      name +
      ':é&amp;b"/></Declaration></Ontology>\n';
    const measure = (limit) => {
      const value = owlXmlStorer[method](
        readOntologySnapshot(ontology),
        OWLDocumentFormats.OWL_XML,
        readOntologyWriterConfiguration(
          manager.getOntologyWriterConfiguration(),
        ),
        { ...defaultDocumentStoragePolicy, maxOutputBytes: limit },
      );
      return method === "render"
        ? value
        : Buffer.concat([...value]).toString("utf8");
    };
    expect(measure(Infinity)).toBe(expected);
    const bytes = Buffer.byteLength(expected);
    expect(measure(bytes)).toBe(expected);
    expect(() => measure(bytes - 1)).toThrow(
      expect.objectContaining({ resource: "outputBytes", limit: bytes - 1 }),
    );
  },
);

test.each([129, 509])(
  "OWL/XML round-trips expression nesting %i within its 512-node budget",
  async (depth) => {
    const manager = new OWLOntologyManager();
    const f = manager.getOWLDataFactory();
    const a = f.getOWLClass(IRI.create("urn:depth:A"));
    let expression = a;
    for (let i = 0; i < depth; i++)
      expression = f.getOWLObjectComplementOf(expression);
    const ontology = manager.createOntology();
    manager.addAxiom(ontology, f.getOWLSubClassOfAxiom(a, expression));
    const target = new StringDocumentTarget();
    await manager.saveOntology(ontology, OWLDocumentFormats.OWL_XML, target);
    const loaded =
      await new OWLOntologyManager().loadOntologyFromOntologyDocument(
        new StringDocumentSource(target.toString()),
      );
    expect(compareOntologies(ontology, loaded).equal).toBe(true);
  },
);

test("OWL/XML counts the Ontology root and rejects depth 513 before target publication", async () => {
  const manager = new OWLOntologyManager();
  const f = manager.getOWLDataFactory();
  const a = f.getOWLClass(IRI.create("urn:depth:A"));
  let expression = a;
  for (let i = 0; i < 510; i++)
    expression = f.getOWLObjectComplementOf(expression);
  const ontology = manager.createOntology();
  manager.addAxiom(ontology, f.getOWLSubClassOfAxiom(a, expression));
  const target = new StringDocumentTarget();
  replaceStringDocumentTargetText(target, "prior text");
  await expect(
    manager.saveOntology(ontology, OWLDocumentFormats.OWL_XML, target),
  ).rejects.toMatchObject({
    cause: { code: "RESOURCE_LIMIT_EXCEEDED", limit: 512 },
  });
  expect(target.toString()).toBe("prior text");
});

test.each([
  ["normative-v1", "langString"],
  ["normative-v1", "dirLangString"],
  ["java-owlapi-5.5.1", "dirLangString"],
])(
  "OWL/XML reopens the datatype-only %s RDF %s literal",
  async (behaviorProfileId, type) => {
    const options = { behaviorProfileId };
    const format = OWLDocumentFormats.OWL_XML;
    const iri = `http://www.w3.org/1999/02/22-rdf-syntax-ns#${type}`;
    const manager = new OWLOntologyManager(options);
    const factory = manager.getOWLDataFactory();
    const ontology = manager.createOntology();
    const annotation = factory.getOWLAnnotation(
      factory.getRDFSLabel(),
      factory.getOWLLiteral("Catalog", factory.getOWLDatatype(IRI.create(iri))),
    );
    manager.applyChange(new AddOntologyAnnotation(ontology, annotation));
    const target = new StringDocumentTarget();
    await manager.saveOntology(ontology, format, target);
    const copy = await new OWLOntologyManager(
      options,
    ).loadOntologyFromOntologyDocument(
      new StringDocumentSource(target.toString(), { format }),
    );
    expect([...copy.getAnnotations()][0].value).toEqual(annotation.value);
  },
);

test("OWL/XML checks the language of a nested annotation at a non-enumerable array index", async () => {
  const manager = new OWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const factory = manager.getOWLDataFactory();
  const ontology = manager.createOntology();
  const property = factory.getRDFSLabel();
  const value = factory.getOWLLiteral("Catalog");
  const annotations = [
    factory.getOWLAnnotation(property, factory.getOWLLiteral("Label", "en_US")),
  ];
  Object.defineProperty(annotations, 0, { enumerable: false });
  Object.freeze(annotations);
  const annotation = new OWLStructuralObject(
    "OWLAnnotation",
    { property, value, annotations },
    [property, value, annotations],
  );
  manager.applyChange(new AddOntologyAnnotation(ontology, annotation));
  const written = [];
  let opened = false;
  const target = new StreamDocumentTarget(async (parts) => {
    opened = true;
    for await (const part of parts) written.push(part);
  });
  await expect(
    manager.saveOntology(ontology, OWLDocumentFormats.OWL_XML, target),
  ).rejects.toMatchObject({
    message: "OWL/XML cannot represent the literal language tag",
    reason: "ONTOLOGY_NOT_REPRESENTABLE",
  });
  expect(opened).toBe(false);
  expect(written).toEqual([]);
});

test("OWL/XML preflights a repeatedly shared singleton subtree once before the output limit", () => {
  const manager = new OWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const factory = manager.getOWLDataFactory();
  const cls = factory.getOWLClass(IRI.create("urn:catalog:Book"));
  const label = factory.getOWLDataProperty(IRI.create("urn:catalog:label"));
  let expression = factory.getOWLDataHasValue(
    label,
    factory.getOWLLiteral("Title", "qaa"),
  );
  for (let index = 0; index < 7; index++)
    expression = factory.getOWLObjectUnionOf([expression]);
  const ontology = manager.createOntology();
  manager.addAxiom(ontology, factory.getOWLSubClassOfAxiom(cls, expression));
  const snapshot = readOntologySnapshot(ontology);
  const writer = readOntologyWriterConfiguration(
    new OWLOntologyWriterConfiguration(),
  );
  const lower = String.prototype.toLowerCase;
  let occurrences = 0;
  const observation = jest
    .spyOn(String.prototype, "toLowerCase")
    .mockImplementation(function () {
      if (this.valueOf() === "qaa") occurrences++;
      return lower.call(this);
    });
  try {
    expect(() =>
      owlXmlStorer.render(snapshot, OWLDocumentFormats.OWL_XML, writer, {
        ...defaultDocumentStoragePolicy,
        maxOutputBytes: 32,
      }),
    ).toThrow(
      expect.objectContaining({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "outputBytes",
        limit: 32,
      }),
    );
    expect(occurrences).toBe(1);
  } finally {
    observation.mockRestore();
  }
});

test("OWL/XML preflights a shared factory operand array once without retaining root axioms", () => {
  const manager = new OWLOntologyManager();
  const factory = manager.getOWLDataFactory();
  const ontology = manager.createOntology();
  const classes = Array.from({ length: 12 }, (_, index) =>
    factory.getOWLClass(IRI.create(`urn:catalog:C${index}`)),
  );
  const base = factory.getOWLEquivalentClassesAxiom(classes);
  const copies = new Set();
  for (let index = 0; index < 6; index++) {
    const copy = base.getAnnotatedAxiom([
      factory.getOWLAnnotation(
        factory.getRDFSLabel(),
        factory.getOWLLiteral(`label ${index}`),
      ),
    ]);
    expect(copy.classExpressions).toBe(base.classExpressions);
    copies.add(copy);
    manager.addAxiom(ontology, copy);
  }
  const snapshot = readOntologySnapshot(ontology);
  const writer = readOntologyWriterConfiguration(
    new OWLOntologyWriterConfiguration(),
  );
  const members = new Set(classes);
  const get = WeakMap.prototype.get;
  const set = WeakMap.prototype.set;
  const ownKeys = Reflect.ownKeys;
  let visits = 0,
    roots = 0,
    scans = 0;
  const reads = jest
    .spyOn(WeakMap.prototype, "get")
    .mockImplementation(function (key) {
      if (members.has(key)) visits++;
      return get.call(this, key);
    });
  const writes = jest
    .spyOn(WeakMap.prototype, "set")
    .mockImplementation(function (key, value) {
      if (copies.has(key)) roots++;
      return set.call(this, key, value);
    });
  const keys = jest.spyOn(Reflect, "ownKeys").mockImplementation((object) => {
    if (object === base.classExpressions) scans++;
    return ownKeys(object);
  });
  try {
    owlXmlStorer.renderBytes(snapshot, OWLDocumentFormats.OWL_XML, writer, {
      ...defaultDocumentStoragePolicy,
      maxOutputBytes: 32,
    });
  } finally {
    keys.mockRestore();
    writes.mockRestore();
    reads.mockRestore();
  }
  expect({ visits, roots, scans }).toEqual({
    visits: classes.length,
    roots: 0,
    scans: 0,
  });
});

test("OWL/XML rechecks both relative heights in emitted order on a deeper shared path", () => {
  const manager = new OWLOntologyManager();
  const factory = manager.getOWLDataFactory();
  const property = factory.getRDFSLabel();
  const value = factory.getOWLLiteral("Catalog");
  const leaf = factory.getOWLAnnotation(property, value);
  const shared = factory.getOWLAnnotation(property, value, [leaf]);
  const outer = factory.getOWLAnnotation(property, value, [shared]);
  const snapshot = {
    ...readOntologySnapshot(manager.createOntology()),
    directOntologyAnnotations: [shared, outer],
  };
  const writer = readOntologyWriterConfiguration(
    new OWLOntologyWriterConfiguration(),
  );
  const bytes = (maxStructureDepth, maxAnnotationDepth) =>
    owlXmlStorer.renderBytes(snapshot, OWLDocumentFormats.OWL_XML, writer, {
      ...defaultDocumentStoragePolicy,
      maxStructureDepth,
      maxAnnotationDepth,
    });
  expect(() => bytes(4, 2)).toThrow(
    expect.objectContaining({ resource: "annotationDepth", limit: 2 }),
  );
  expect(() => bytes(4, 3)).toThrow(
    expect.objectContaining({ resource: "outputDepth", limit: 4 }),
  );
  expect(new TextDecoder().decode([...bytes(5, 3)][0])).toContain("Catalog");
});

test.each(["annotations", "singleton", "chain"])(
  "OWL/XML rejects a custom %s iterator before opening the byte renderer",
  (which) => {
    const manager = new OWLOntologyManager();
    const factory = manager.getOWLDataFactory();
    const base = readOntologySnapshot(manager.createOntology());
    const writer = readOntologyWriterConfiguration(
      new OWLOntologyWriterConfiguration(),
    );
    const cls = factory.getOWLClass(IRI.create("urn:catalog:Book"));
    const property = factory.getOWLObjectProperty(
      IRI.create("urn:catalog:related"),
    );
    const label = factory.getRDFSLabel();
    const text = factory.getOWLLiteral("Catalog");
    const custom = (member) => {
      const values = [member];
      Object.defineProperty(values, Symbol.iterator, {
        value() {
          throw new Error("custom iterator should not run");
        },
      });
      return Object.freeze(values);
    };
    const empty = Object.freeze([]);
    let snapshot;
    if (which === "annotations") {
      const annotations = custom(factory.getOWLAnnotation(label, text));
      const annotation = new OWLStructuralObject(
        "OWLAnnotation",
        { property: label, value: text, annotations },
        [label, text, annotations],
      );
      snapshot = { ...base, directOntologyAnnotations: [annotation] };
    } else {
      const chain = custom(property);
      const operands = custom(cls);
      const expression = new OWLStructuralObject(
        "OWLObjectUnionOf",
        { operands },
        [operands],
      );
      const axiom =
        which === "chain"
          ? new OWLStructuralObject(
              "OWLSubPropertyChainOfAxiom",
              { chain, superProperty: property, annotations: empty },
              [chain, property, empty],
            )
          : new OWLStructuralObject(
              "OWLSubClassOfAxiom",
              { subClass: cls, superClass: expression, annotations: empty },
              [cls, expression, empty],
            );
      snapshot = { ...base, directAxioms: [axiom] };
    }
    expect(() =>
      owlXmlStorer.renderBytes(snapshot, OWLDocumentFormats.OWL_XML, writer),
    ).toThrow("Not an immutable package structural model");
  },
);

test("Java OWL/XML writes mixed-case language spelling and reloads the same language tag", async () => {
  const options = { behaviorProfileId: "java-owlapi-5.5.1" };
  const manager = new OWLOntologyManager(options);
  const factory = manager.getOWLDataFactory();
  const ontology = manager.createOntology();
  const plainLiteral = factory.getOWLDatatype(
    IRI.create("http://www.w3.org/1999/02/22-rdf-syntax-ns#PlainLiteral"),
  );
  const literal = factory.getOWLLiteral("hello@EN", plainLiteral);
  expect(literal.language).toBe("EN");
  manager.applyChange(
    new AddOntologyAnnotation(
      ontology,
      factory.getOWLAnnotation(factory.getRDFSLabel(), literal),
    ),
  );
  const target = new StringDocumentTarget();
  await manager.saveOntology(ontology, OWLDocumentFormats.OWL_XML, target);
  expect(target.toString()).toContain('<Literal xml:lang="EN">hello</Literal>');
  const reopened = await new OWLOntologyManager(
    options,
  ).loadOntologyFromOntologyDocument(
    new StringDocumentSource(target.toString(), {
      format: OWLDocumentFormats.OWL_XML,
    }),
  );
  const [annotation] = reopened.getAnnotations();
  expect(annotation.value).toMatchObject({
    lexicalForm: "hello",
    language: "en",
  });
});

test("OWL/XML reports annotation depth before inspecting an over-depth language", async () => {
  const manager = new OWLOntologyManager();
  const factory = manager.getOWLDataFactory();
  const ontology = manager.createOntology();
  const property = factory.getRDFSLabel();
  let annotation = factory.getOWLAnnotation(
    property,
    factory.getOWLLiteral("Label", "en_US"),
  );
  for (let depth = 1; depth <= 64; depth++)
    annotation = factory.getOWLAnnotation(
      property,
      factory.getOWLLiteral("Outer"),
      [annotation],
    );
  manager.applyChange(new AddOntologyAnnotation(ontology, annotation));
  const target = new StringDocumentTarget();
  await expect(
    manager.saveOntology(ontology, OWLDocumentFormats.OWL_XML, target),
  ).rejects.toMatchObject({
    cause: {
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "annotationDepth",
      limit: 64,
    },
  });
  expect(target.toString()).toBe("");
});

test("OWL/XML rejects XML 1.0 control characters with its representability reason before publication", async () => {
  const manager = new OWLOntologyManager();
  const f = manager.getOWLDataFactory();
  const ontology = manager.createOntology();
  manager.addAxiom(
    ontology,
    f.getOWLAnnotationAssertionAxiom(
      f.getRDFSLabel(),
      IRI.create("urn:xml:subject"),
      f.getOWLLiteral("a\u0001b"),
    ),
  );
  const target = new StringDocumentTarget();
  replaceStringDocumentTargetText(target, "prior text");
  await expect(
    manager.saveOntology(ontology, OWLDocumentFormats.OWL_XML, target),
  ).rejects.toMatchObject({ reason: "ONTOLOGY_NOT_REPRESENTABLE" });
  expect(target.toString()).toBe("prior text");
});

test.each(["OWL_XML", "TURTLE", "FUNCTIONAL"])(
  "%s enforces the admitted annotation-depth ceiling before target publication",
  async (format) => {
    const manager = new OWLOntologyManager();
    const factory = manager.getOWLDataFactory();
    const ontology = manager.createOntology();
    let annotation = factory.getOWLAnnotation(
      factory.getRDFSLabel(),
      factory.getOWLLiteral("inner"),
    );
    for (let depth = 1; depth < 64; depth++)
      annotation = factory.getOWLAnnotation(
        factory.getRDFSLabel(),
        factory.getOWLLiteral("outer"),
        [annotation],
      );
    manager.applyChange(new AddOntologyAnnotation(ontology, annotation));
    const target = new StringDocumentTarget();
    await manager.saveOntology(ontology, OWLDocumentFormats[format], target);
    const prior = target.toString();
    const reloaded =
      await new OWLOntologyManager().loadOntologyFromOntologyDocument(
        new StringDocumentSource(prior, { format: OWLDocumentFormats[format] }),
      );
    expect(compareOntologies(ontology, reloaded).equal).toBe(true);
    manager.applyChange(
      new AddOntologyAnnotation(
        ontology,
        factory.getOWLAnnotation(
          factory.getRDFSLabel(),
          factory.getOWLLiteral("one too many"),
          [annotation],
        ),
      ),
    );
    await expect(
      manager.saveOntology(ontology, OWLDocumentFormats[format], target),
    ).rejects.toMatchObject({
      name: "OWLOntologyStorageError",
      cause: { name: "ResourceLimitError" },
    });
    expect(target.toString()).toBe(prior);
  },
);

test.each(["OWL_XML", "TURTLE"])(
  "%s rejects unattached source expressions without replacing the target",
  async (format) => {
    const manager = new OWLOntologyManager();
    const ontology = await manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(
        `
    @prefix owl: <http://www.w3.org/2002/07/owl#> .
    <urn:unattached:ontology> a owl:Ontology .
    <urn:unattached:A> a owl:Class .
    <urn:unattached:p> a owl:ObjectProperty .
    [] a owl:Restriction; owl:onProperty <urn:unattached:p>; owl:someValuesFrom <urn:unattached:A> .
  `,
        { format: "turtle" },
      ),
      { parsingMode: "preserve" },
    );
    expect(
      readOntologySnapshot(ontology).documentMetadata.sourceStructure
        .expressions.length,
    ).toBeGreaterThan(0);
    const target = new StringDocumentTarget();
    replaceStringDocumentTargetText(target, "prior complete text");
    await expect(
      manager.saveOntology(ontology, OWLDocumentFormats[format], target),
    ).rejects.toMatchObject({
      name: "OWLOntologyStorageError",
      reason: "ONTOLOGY_NOT_REPRESENTABLE",
      sourceKind: "unattached-expression",
    });
    expect(target.toString()).toBe("prior complete text");
  },
);

test.each(["OWL_XML", "TURTLE"])(
  "%s storage retains every supported kind and direct identity without acquisition",
  async (format) => {
    let loads = 0;
    const manager = new OWLOntologyManager({
      documentLoader: {
        load() {
          loads++;
          throw new Error("no network");
        },
      },
    });
    const ontology = await manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(source),
      { parsingMode: "strict" },
    );
    if (format === "TURTLE") {
      // Author missing declarations without adding a plain variant beside an
      // already annotated declaration: RDF cannot distinguish both variants.
      const declared = new Set(
        [...ontology.getAxiomsByType("OWLDeclarationAxiom")].map((axiom) =>
          axiom.entity.structuralKey(),
        ),
      );
      manager.addAxioms(
        ontology,
        [...ontology.getSignature()]
          .filter((entity) => !declared.has(entity.structuralKey()))
          .map((entity) =>
            manager.getOWLDataFactory().getOWLDeclarationAxiom(entity),
          ),
      );
    }
    const target = new StringDocumentTarget();
    await manager
      .saveOntology(ontology, OWLDocumentFormats[format], target)
      .catch((cause) => {
        throw new Error(
          `Save failed: ${cause.message}; mismatch: ${JSON.stringify(cause.mismatch)}`,
          { cause },
        );
      });
    expect(target.toString().length).toBeGreaterThan(500);
    const reloaded =
      await new OWLOntologyManager().loadOntologyFromOntologyDocument(
        new StringDocumentSource(
          target.toString(),
          undefined,
          OWLDocumentFormats[format],
        ),
        { parsingMode: "strict" },
      );
    expect(compareOntologies(ontology, reloaded).equal).toBe(true);
    expect(loads).toBe(0);
  },
);

test.each(["OWL_XML", "TURTLE"])(
  "%s fails atomically for unsupported parameters",
  async (format) => {
    const manager = new OWLOntologyManager();
    const ontology = manager.createOntology();
    const target = new StringDocumentTarget();
    replaceStringDocumentTargetText(target, "prior text");
    const error = await manager
      .saveOntology(
        ontology,
        OWLDocumentFormats[format].withParameter("unknown", true),
        target,
      )
      .then(
        () => {
          throw new Error("Unsupported parameters were accepted");
        },
        (cause) => cause,
      );
    expect(error).toBeInstanceOf(OWLOntologyStorageError);
    expect(error).not.toBeInstanceOf(OWLStorerNotFoundError);
    expect(error.message).toContain("does not support output parameters");
    expect(target.toString()).toBe("prior text");
  },
);

test("OWL/XML preserves attribute whitespace and literal CR, tab, quotes and XML delimiters", async () => {
  const manager = new OWLOntologyManager();
  const f = manager.getOWLDataFactory();
  const ontology = manager.createOntology(
    f.getOWLOntologyID(IRI.create("urn:xml:ontology")),
  );
  manager.addAxiom(
    ontology,
    f.getOWLAnnotationAssertionAxiom(
      f.getRDFSLabel(),
      IRI.create("urn:xml:subject"),
      f.getOWLLiteral('a\r\nb\t<&"😀'),
    ),
  );
  const target = new StringDocumentTarget();
  await manager.saveOntology(ontology, OWLDocumentFormats.OWL_XML, target);
  const reloaded =
    await new OWLOntologyManager().loadOntologyFromOntologyDocument(
      new StringDocumentSource(target.toString()),
    );
  expect(compareOntologies(ontology, reloaded).equal).toBe(true);
});

test.each(["OWL_XML", "TURTLE"])(
  "%s rejects excessively deep authored input with a resource cause and unchanged text",
  async (format) => {
    const manager = new OWLOntologyManager();
    const f = manager.getOWLDataFactory();
    const a = f.getOWLClass(IRI.create("urn:deep:A"));
    let expression = a;
    for (let depth = 0; depth < 1200; depth++)
      expression = f.getOWLObjectComplementOf(expression);
    const ontology = manager.createOntology();
    manager.addAxiom(ontology, f.getOWLSubClassOfAxiom(a, expression));
    const target = new StringDocumentTarget();
    replaceStringDocumentTargetText(target, "prior text");
    await expect(
      manager.saveOntology(ontology, OWLDocumentFormats[format], target),
    ).rejects.toMatchObject({ cause: { code: "RESOURCE_LIMIT_EXCEEDED" } });
    expect(target.toString()).toBe("prior text");
  },
);

test("Turtle rejects ambiguous annotated/plain RDF declarations without publishing partial text", async () => {
  const manager = new OWLOntologyManager();
  const f = manager.getOWLDataFactory();
  const ontology = manager.createOntology();
  const entity = f.getOWLClass(IRI.create("urn:turtle:ambiguous"));
  const annotation = f.getOWLAnnotation(
    f.getRDFSLabel(),
    f.getOWLLiteral("note"),
  );
  manager.addAxioms(ontology, [
    f.getOWLDeclarationAxiom(entity),
    f.getOWLDeclarationAxiom(entity, [annotation]),
  ]);
  const target = new StringDocumentTarget();
  replaceStringDocumentTargetText(target, "prior complete text");
  await expect(
    manager.saveOntology(ontology, OWLDocumentFormats.TURTLE, target),
  ).rejects.toMatchObject({ reason: "ONTOLOGY_NOT_REPRESENTABLE" });
  expect(target.toString()).toBe("prior complete text");
});
