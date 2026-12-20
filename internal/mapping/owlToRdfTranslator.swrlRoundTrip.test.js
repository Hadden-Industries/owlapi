import {
  IRI,
  OWLDocumentFormats,
  OWLManager,
  OWLDataFactory,
  OWLOntology,
  StreamDocumentSource,
  StreamDocumentTarget,
  StringDocumentSource,
  StringDocumentTarget,
} from "../../index.js";
import { RDF_VOCABULARY, SWRL_VOCABULARY } from "../rdfjs/vocabulary.js";
import { RDFXMLDocumentFormat } from "../../formats/rdfXMLDocumentFormat.js";
import { swrlClassAtom, swrlRule, swrlVariable } from "../model/swrl.js";

const createManager = (options = {}) =>
  OWLManager.createOWLOntologyManager({
    ...options,
    behaviorProfileId: "java-owlapi-5.5.1",
  });

const load = (manager, text, format = OWLDocumentFormats.FUNCTIONAL) =>
  manager.loadOntologyFromOntologyDocument(
    new StringDocumentSource(text, { format }),
    manager.getOntologyLoaderConfiguration().setStrict(false),
  );

const formats = [OWLDocumentFormats.RDF_XML, OWLDocumentFormats.TURTLE];
const libraryIri = "urn:example:library";
const libraryDocumentIri = "urn:example:mapped-library";
const tagIri = "urn:example:tag";
const parentIri = "urn:example:parent";

test.each(formats)(
  "a sole self-import takes precedence over a library version in $key",
  async (format) => {
    const setup = async () => {
      const manager = createManager();
      await load(
        manager,
        `Ontology(<urn:example:library> <urn:example:self> Declaration(DataProperty(<${tagIri}>)))`,
      );
      return manager;
    };
    const manager = await setup();
    const root = await load(
      manager,
      `Ontology(<urn:example:self> Import(<urn:example:self>) DLSafeRule(Annotation(<${tagIri}> "one") Body() Head()))`,
    );
    expect(manager.importsClosure(root)).toEqual([root]);
    const [rule] = root.getAxiomsByType("SWRLRule");
    const text = new StringDocumentTarget(),
      chunks = [];
    await manager.saveOntology(root, format, text);
    await manager.saveOntology(
      root,
      format,
      new StreamDocumentTarget(async (bytes) => {
        for await (const part of bytes) chunks.push(Buffer.from(part));
      }),
    );
    expect(Buffer.concat(chunks).toString()).toBe(text.toString());
    for (const hint of [format, undefined]) {
      const reader = await setup();
      const restored = await reader.loadOntologyFromOntologyDocument(
        new StringDocumentSource(text.toString(), { format: hint }),
        { parsingMode: "compatible" },
      );
      expect(reader.importsClosure(restored)).toEqual([restored]);
      expect(restored.containsAxiom(rule)).toBe(true);
      expect(
        [...restored.getImportsDeclarations()].map((d) => d.iri.value),
      ).toEqual(["urn:example:self"]);
    }
  },
);

const createLibraryWithBody = (body, activity) =>
  createManager({
    iriMappers: [
      {
        getDocumentIRI(iri) {
          activity.push(["map", iri.value]);
          return iri.value === libraryIri
            ? IRI.create(libraryDocumentIri)
            : undefined;
        },
      },
    ],
    documentLoader: {
      authorize(iri) {
        activity.push(["authorize", iri.value]);
        return iri.value === libraryDocumentIri;
      },
      load(iri) {
        activity.push(["load", iri.value]);
        return new StringDocumentSource(`Ontology(<${libraryIri}> ${body})`, {
          documentIRI: iri,
          format: OWLDocumentFormats.FUNCTIONAL,
        });
      },
    },
  });

const createLibraryManager = (declaration, activity) =>
  createLibraryWithBody(`Declaration(${declaration})`, activity);

const ruleWithLibrary = (localAxiom = "") =>
  `Ontology(<urn:example:root> Import(<${libraryIri}>) ${localAxiom}
    DLSafeRule(Annotation(<${tagIri}> "value") Body() Head()))`;

const xmlRule = (xml) => `Ontology(<urn:example:lexical>
  Declaration(AnnotationProperty(<urn:example:markup>))
  Declaration(AnnotationProperty(<urn:example:note>))
  DLSafeRule(
    Annotation(<urn:example:markup> ${JSON.stringify(xml)}^^<${RDF_VOCABULARY.xmlLiteral}>)
    Annotation(<urn:example:note> "A & B < C"@en)
    Body() Head()))`;

test.each(formats)(
  "preserves the lexical forms and datatypes of literal rule annotations in $key",
  async (format) => {
    const manager = createManager();
    const xml = '<p:em xmlns:p="urn:example:xml">note</p:em>';
    const source = await load(manager, xmlRule(xml));
    const [rule] = source.getAxiomsByType("SWRLRule");
    const target = new StringDocumentTarget();
    await manager.saveOntology(source, format, target);
    if (format === OWLDocumentFormats.RDF_XML)
      expect(target.toString()).toContain(`rdf:parseType="Literal">${xml}`);
    const loaded = await load(createManager(), target.toString(), format);
    expect(loaded.containsAxiom(rule)).toBe(true);
  },
);

test("keeps RDF/XML validation for malformed rule XML annotations", async () => {
  const manager = createManager();
  const source = await load(
    manager,
    `Ontology(DLSafeRule(Annotation(<urn:example:markup>
      "<em>"^^<${RDF_VOCABULARY.xmlLiteral}>) Body() Head()))`,
  );
  const target = new StringDocumentTarget();
  await expect(
    manager.saveOntology(source, OWLDocumentFormats.RDF_XML, target),
  ).rejects.toThrow("XML literal is not self contained");
});

test("keeps the RDF/XML reader's lexical identity for a Unicode XML namespace", async () => {
  const manager = createManager();
  const lexical = '<p:em xmlns:p="urn:example:é">note</p:em>';
  const source = await load(manager, xmlRule(lexical));
  const [rule] = source.getAxiomsByType("SWRLRule");
  const chunks = [];
  const target = new StreamDocumentTarget(async (stream) => {
    for await (const chunk of stream) chunks.push(chunk);
  });
  const format = OWLDocumentFormats.RDF_XML;
  await manager.saveOntology(source, format, target);
  const decoder = new TextDecoder();
  let text = "";
  for (const chunk of chunks) text += decoder.decode(chunk, { stream: true });
  text += decoder.decode();
  expect(text).toContain(`rdf:parseType="Literal">${lexical}`);
  const receiver = createManager();
  const loaded = await receiver.loadOntologyFromOntologyDocument(
    new StreamDocumentSource(() => chunks, { format }),
    receiver.getOntologyLoaderConfiguration().setStrict(false),
  );
  expect(loaded.containsAxiom(rule)).toBe(true);
});

test("refuses non-preservable SWRL XML for RDF/XML before publication and keeps its Turtle identity", async () => {
  const manager = createManager();
  const string = new StringDocumentTarget();
  const prior = await load(manager, "Ontology(<urn:example:prior>)");
  await manager.saveOntology(prior, OWLDocumentFormats.RDF_XML, string);
  const previous = string.toString();
  for (const lexical of [
    "<p:em xmlns:p='urn:example:xml'>note</p:em>",
    '<em xmlns="urn:example:xml">note</em>',
    "<em>note</em>",
  ]) {
    const owner = createManager();
    const source = await load(owner, xmlRule(lexical));
    let opened = false;
    const stream = new StreamDocumentTarget((chunks) => {
      opened = true;
      for (const chunk of chunks) void chunk;
    });
    for (const target of [string, stream])
      await expect(
        owner.saveOntology(source, OWLDocumentFormats.RDF_XML, target),
      ).rejects.toMatchObject({
        reason: "ONTOLOGY_NOT_REPRESENTABLE",
        message: expect.stringContaining("lexical form"),
      });
    expect(opened).toBe(false);
    expect(string.toString()).toBe(previous);

    const target = new StringDocumentTarget();
    await owner.saveOntology(source, OWLDocumentFormats.TURTLE, target);
    const loaded = await load(
      createManager(),
      target.toString(),
      OWLDocumentFormats.TURTLE,
    );
    expect(
      loaded.containsAxiom([...source.getAxiomsByType("SWRLRule")][0]),
    ).toBe(true);
  }
});

test.each(formats)(
  "ordinary RDF type annotations cannot introduce SWRL structure in $key",
  async (format) => {
    const manager = createManager();
    const target = new StringDocumentTarget();
    const ordinary = await load(manager, "Ontology(<urn:example:ordinary>)");
    await manager.saveOntology(ordinary, format, target);
    const before = target.toString();

    for (const [type, rule] of [
      [SWRL_VOCABULARY.Imp, ""],
      [SWRL_VOCABULARY.Variable, "DLSafeRule(Body() Head())"],
    ]) {
      const ontology = await load(
        manager,
        `Ontology(AnnotationAssertion(<${RDF_VOCABULARY.type}> <urn:example:subject> <${type}>) ${rule})`,
      );
      await expect(
        manager.saveOntology(ontology, format, target),
      ).rejects.toMatchObject({ reason: "ONTOLOGY_NOT_REPRESENTABLE" });
      expect(target.toString()).toBe(before);

      let opened = false;
      const stream = new StreamDocumentTarget((chunks) => {
        opened = true;
        for (const chunk of chunks) void chunk;
      });
      await expect(
        manager.saveOntology(ontology, format, stream),
      ).rejects.toMatchObject({ reason: "ONTOLOGY_NOT_REPRESENTABLE" });
      expect(opened).toBe(false);
    }
  },
);

test.each(formats)(
  "literal rule annotations cannot be published with conflicting RDF roles in $key",
  async (format) => {
    for (const definition of [
      "Declaration(DataProperty(<urn:example:tag>))",
      "Declaration(ObjectProperty(<urn:example:tag>))",
      "Declaration(DataProperty(<urn:example:sub>)) SubDataPropertyOf(<urn:example:sub> <urn:example:tag>)",
    ]) {
      const manager = createManager();
      const ontology = await load(
        manager,
        `Ontology(${definition} DLSafeRule(Annotation(<urn:example:tag> "value") Body() Head()))`,
      );
      const target = new StringDocumentTarget();
      await expect(
        manager.saveOntology(ontology, format, target),
      ).rejects.toMatchObject({ reason: "ONTOLOGY_NOT_REPRESENTABLE" });
      expect(target.toString()).toBe("");
    }
  },
);

const annotatedRuleFixture = async (manager, ambiguous = false) => {
  const source = await load(
    manager,
    `Ontology(
    Declaration(AnnotationProperty(<${tagIri}>))
    ${ambiguous ? `Declaration(DataProperty(<${tagIri}>))` : ""}
    DLSafeRule(Body() Head()))`,
  );
  const [base] = source.getAxiomsByType("SWRLRule");
  manager.removeAxiom(source, base);
  const factory = manager.getOWLDataFactory();
  const property = factory.getOWLAnnotationProperty(IRI.create(tagIri));
  const addRule = (...languages) => {
    const rule = base.getAnnotatedAxiom(
      languages.map((language) =>
        factory.getOWLAnnotation(
          property,
          factory.getOWLLiteral(
            `note@${language}`,
            IRI.create(RDF_VOCABULARY.langString),
          ),
        ),
      ),
    );
    expect(rule.annotations).toHaveLength(languages.length);
    manager.addAxiom(source, rule);
  };
  return { source, addRule };
};

const plainType = IRI.create(
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#PlainLiteral",
);

async function expectNoPublication(manager, ontology, format) {
  let opened = false;
  const stream = new StreamDocumentTarget(async (parts) => {
    opened = true;
    for await (const part of parts) void part;
  });
  const string = new StringDocumentTarget();
  for (const target of [stream, string])
    await expect(
      manager.saveOntology(ontology, format, target),
    ).rejects.toMatchObject({
      code: "ONTOLOGY_STORAGE_FAILED",
      reason: "ONTOLOGY_NOT_REPRESENTABLE",
    });
  expect(opened).toBe(false);
  expect(string.toString()).toBe("");
}

async function dataRangeRuleFixture() {
  const manager = createManager();
  const { source } = await annotatedRuleFixture(manager, true);
  const f = manager.getOWLDataFactory();
  const property = f.getOWLDataProperty(IRI.create("urn:catalog:label"));
  manager.addAxiom(source, f.getOWLDeclarationAxiom(property));
  const variable = swrlVariable(IRI.create("urn:catalog:item"));
  const annotation = f.getOWLAnnotation(
    f.getOWLAnnotationProperty(IRI.create(tagIri)),
    f.getOWLLiteral("note"),
  );
  const addRange = (range, side = "body") => {
    const atom = swrlClassAtom(
      f.getOWLDataSomeValuesFrom([property], range),
      variable,
    );
    manager.addAxiom(
      source,
      swrlRule(side === "body" ? [atom] : [], side === "head" ? [atom] : [], [
        annotation,
      ]),
    );
  };
  const oneOf = (tag, xml) =>
    f.getOWLDataOneOf([
      f.getOWLLiteral("book@" + tag, plainType),
      ...(xml
        ? [f.getOWLLiteral(xml, IRI.create(RDF_VOCABULARY.xmlLiteral))]
        : []),
    ]);
  return { manager, source, f, addRange, oneOf };
}

test.each(["body", "head"])(
  "refuses XML and language folds that would merge SWRL %s class predicates",
  async (side) => {
    const { manager, source, addRange, oneOf } = await dataRangeRuleFixture();
    addRange(oneOf("en-GB", "<p:em xmlns:p='urn:catalog:'>note</p:em>"), side);
    addRange(oneOf("en-gb", '<p:em xmlns:p="urn:catalog:">note</p:em>'), side);
    expect(source.getAxiomsByType("SWRLRule").size).toBe(2);
    await expectNoPublication(manager, source, OWLDocumentFormats.RDF_XML);
    const turtle = new StringDocumentTarget();
    await manager.saveOntology(source, OWLDocumentFormats.TURTLE, turtle);
    const restored = await load(
      createManager(),
      turtle.toString(),
      OWLDocumentFormats.TURTLE,
    );
    expect(restored.getAxiomsByType("SWRLRule").size).toBe(2);
  },
);

test.each(formats)(
  "reports folded nested data range operands as unrepresentable in $key",
  async (format) => {
    for (const constructor of [
      "getOWLDataUnionOf",
      "getOWLDataIntersectionOf",
    ]) {
      const { manager, source, f, addRange, oneOf } =
        await dataRangeRuleFixture();
      const range = f[constructor]([oneOf("en-GB"), oneOf("en-gb")]);
      expect(range.operands).toHaveLength(2);
      addRange(range);
      await expectNoPublication(manager, source, format);
    }
  },
);

test.each(formats)(
  "refuses preserved singleton data ranges on both rule sides in $key",
  async (format) => {
    for (const [kind, side] of [
      ["DataUnionOf", "Body"],
      ["DataIntersectionOf", "Head"],
    ]) {
      for (const language of ["en-GB", "en"]) {
        const manager = createManager();
        const item = `DataOneOf("book@${language}"^^<${plainType.value}>)`;
        const atom = `ClassAtom(DataSomeValuesFrom(<urn:catalog:label> ${kind}(${item} ${item})) Variable(<urn:catalog:item>))`;
        const text = `Ontology(<urn:catalog> Declaration(DataProperty(<urn:catalog:label>))
        DLSafeRule(Body(${side === "Body" ? atom : ""}) Head(${side === "Head" ? atom : ""})))`;
        const source = await manager.loadOntologyFromOntologyDocument(
          new StringDocumentSource(text, {
            format: OWLDocumentFormats.FUNCTIONAL,
          }),
          { parsingMode: "preserve" },
        );
        const [rule] = source.getAxiomsByType("SWRLRule");
        const range = rule[side.toLowerCase()][0].predicate.filler;
        expect(range.operands).toHaveLength(1);
        await expectNoPublication(manager, source, format);
      }
    }
  },
);

test("reports the scope of an unembeddable XML literal inside an unannotated rule predicate", async () => {
  const manager = createManager();
  const { source } = await annotatedRuleFixture(manager);
  const factory = manager.getOWLDataFactory();
  const predicate = factory.getOWLDataHasValue(
    factory.getOWLDataProperty(IRI.create("urn:catalog:label")),
    factory.getOWLLiteral(
      '<?xml version="1.0"?><leaf/>',
      IRI.create(RDF_VOCABULARY.xmlLiteral),
    ),
  );
  const atom = swrlClassAtom(
    predicate,
    swrlVariable(IRI.create("urn:catalog:item")),
  );
  manager.addAxiom(source, swrlRule([atom], []));
  const target = new StringDocumentTarget();
  await expect(
    manager.saveOntology(source, OWLDocumentFormats.RDF_XML, target),
  ).rejects.toMatchObject({
    message: "An XML literal cannot be embedded in a SWRL rule",
    reason: "ONTOLOGY_NOT_REPRESENTABLE",
    cause: { code: "XML_PARSE_ERROR" },
  });
  expect(target.toString()).toBe("");
});

test.each(formats)(
  "keeps two distinct data range operands after folding in $key",
  async (format) => {
    for (const constructor of [
      "getOWLDataUnionOf",
      "getOWLDataIntersectionOf",
    ]) {
      const { manager, source, addRange, oneOf, f } =
        await dataRangeRuleFixture();
      addRange(f[constructor]([oneOf("en-GB"), oneOf("fr")]));
      const target = new StringDocumentTarget();
      await manager.saveOntology(source, format, target);
      const reloaded = await load(createManager(), target.toString(), format);
      const [rule] = reloaded.getAxiomsByType("SWRLRule");
      expect(
        rule.body[0].predicate.filler.operands
          .map((o) => o.values[0].language)
          .sort(),
      ).toEqual(["en-gb", "fr"]);
    }
  },
);

test.each(["ordinary", "annotation", "predicate"])(
  "refuses an invalid nested xml:base in a Java %s XML literal before either target opens",
  async (kind) => {
    const xml =
      '<p:r xmlns:p="urn:catalog:" xml:base="chapter/"><p:b xml:base="urn:bad%"></p:b></p:r>';
    if (kind === "predicate") {
      const { manager, source, oneOf, addRange } = await dataRangeRuleFixture();
      addRange(oneOf("en", xml));
      await expectNoPublication(manager, source, OWLDocumentFormats.RDF_XML);
      return;
    }
    const manager = createManager();
    const source =
      kind === "annotation"
        ? await load(manager, xmlRule(xml))
        : await load(
            manager,
            `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:owl="http://www.w3.org/2002/07/owl#" xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#"><owl:Ontology rdf:about="urn:example:entry"><rdfs:comment rdf:datatype="${RDF_VOCABULARY.xmlLiteral}"><![CDATA[${xml}]]></rdfs:comment></owl:Ontology></rdf:RDF>`,
            OWLDocumentFormats.RDF_XML,
          );
    if (kind === "ordinary")
      expect([...source.getAnnotations()][0].value.lexicalForm).toBe(xml);
    await expectNoPublication(manager, source, OWLDocumentFormats.RDF_XML);
  },
);

test("preserves scoped relative XML bases in a rule predicate under the writer's selected default namespace", async () => {
  const xml =
    '<p:r xmlns:p="urn:catalog:" xml:base="chapter/"><p:b xml:base="../appendix/"></p:b></p:r>';
  const { manager, source, oneOf, addRange } = await dataRangeRuleFixture();
  addRange(oneOf("en", xml));
  const [rule] = source.getAxiomsByType("SWRLRule");
  const format = new RDFXMLDocumentFormat();
  format.setDefaultPrefix("https://library.example/books#");
  const target = new StringDocumentTarget();
  await manager.saveOntology(source, format, target);
  expect(target.toString()).toContain(
    'xml:base="https://library.example/books"',
  );
  expect(target.toString()).toContain(xml);
  const loaded = await load(
    createManager(),
    target.toString(),
    OWLDocumentFormats.RDF_XML,
  );
  expect(loaded.containsAxiom(rule)).toBe(true);
});

test.each([
  ["typed Java suffixes", "EN ", "en ", false],
  ["cross-profile PlainLiteral suffixes", "Ka", "ka", true],
])(
  "refuses direct rule annotations that collapse through %s",
  async (_label, first, second, crossProfile) => {
    const manager = createManager();
    const { source } = await annotatedRuleFixture(manager);
    const f = manager.getOWLDataFactory();
    const literalFactory = crossProfile ? new OWLDataFactory() : f;
    const property = f.getOWLAnnotationProperty(IRI.create(tagIri));
    const annotations = [first, second].map((tag) =>
      f.getOWLAnnotation(
        property,
        literalFactory.getOWLLiteral("note@" + tag, plainType),
      ),
    );
    expect(annotations.map((a) => a.value.language)).toEqual(
      literalFactory === f ? [first, second] : ["", ""],
    );
    const rule = swrlRule([], [], annotations);
    expect(rule.annotations).toHaveLength(2);
    manager.addAxiom(source, rule);
    await expectNoPublication(manager, source, OWLDocumentFormats.RDF_XML);
  },
);

async function predicateFixture(
  side,
  tags,
  annotated = true,
  ambiguous = false,
) {
  const manager = createManager();
  const { source } = await annotatedRuleFixture(manager, ambiguous);
  const f = manager.getOWLDataFactory();
  const property = f.getOWLDataProperty(IRI.create("urn:catalog:label"));
  manager.addAxiom(source, f.getOWLDeclarationAxiom(property));
  const variable = swrlVariable(IRI.create("urn:catalog:item"));
  const annotations = annotated
    ? [
        f.getOWLAnnotation(
          f.getOWLAnnotationProperty(IRI.create(tagIri)),
          f.getOWLLiteral("note@en-GB", plainType),
        ),
      ]
    : [];
  for (const tag of tags) {
    const predicate = f.getOWLDataHasValue(
      property,
      f.getOWLLiteral("book@" + tag, plainType),
    );
    const atoms = [swrlClassAtom(predicate, variable)];
    manager.addAxiom(
      source,
      swrlRule(
        side === "body" ? atoms : [],
        side === "head" ? atoms : [],
        annotations,
      ),
    );
  }
  expect(source.getAxiomsByType("SWRLRule").size).toBe(tags.length);
  return { manager, source };
}

test.each(["body", "head"])(
  "refuses whole rules that merge through %s predicates",
  async (side) => {
    for (const annotated of [true, false]) {
      const { manager, source } = await predicateFixture(
        side,
        ["Ka", "ka"],
        annotated,
      );
      await expectNoPublication(manager, source, OWLDocumentFormats.RDF_XML);
    }
  },
);

test.each(formats)(
  "refuses folded atoms and nested predicate members within one rule in $key",
  async (format) => {
    for (const nested of [false, true]) {
      const { manager, source } = await predicateFixture(
        "head",
        ["en-GB", "en-gb"],
        false,
      );
      const atoms = [];
      for (const rule of [...source.getAxiomsByType("SWRLRule")]) {
        atoms.push(...rule.head);
        manager.removeAxiom(source, rule);
      }
      const predicate = manager
        .getOWLDataFactory()
        .getOWLObjectIntersectionOf(atoms.map((atom) => atom.predicate));
      const combined = swrlRule(
        [],
        nested ? [swrlClassAtom(predicate, atoms[0].argument)] : atoms,
      );
      expect(combined.head).toHaveLength(nested ? 1 : 2);
      manager.addAxiom(source, combined);
      await expectNoPublication(manager, source, format);
    }
  },
);

test.each(formats)(
  "retains distinct class predicates and direct annotation roles in $key",
  async (format) => {
    const { manager, source } = await predicateFixture(
      "body",
      ["en-GB", "fr"],
      true,
      true,
    );
    const target = new StringDocumentTarget();
    await manager.saveOntology(source, format, target);
    const loaded = await load(createManager(), target.toString(), format);
    const rules = [...loaded.getAxiomsByType("SWRLRule")];
    expect(rules).toHaveLength(2);
    expect(rules.map((r) => r.body[0].predicate.value.language).sort()).toEqual(
      ["en-gb", "fr"],
    );
    for (const rule of rules) {
      expect(rule.annotations).toHaveLength(1);
      expect(rule.annotations[0].value.language).toBe("en-gb");
      expect(rule.annotations[0].property.iri.value).toBe(tagIri);
    }
  },
);

test.each(formats)(
  "rejects language folds that merge rule annotations or whole rules before opening $key",
  async (format) => {
    for (const separate of [false, true]) {
      const manager = createManager();
      const { source, addRule } = await annotatedRuleFixture(manager);
      if (separate) {
        addRule("en-GB");
        addRule("en-gb");
      } else addRule("en-GB", "en-gb");
      expect(source.getAxiomsByType("SWRLRule").size).toBe(separate ? 2 : 1);
      await expectNoPublication(manager, source, format);
    }
  },
);

test.each(formats)(
  "compares ambiguous rule predicates using the Java RDF language spelling in $key",
  async (format) => {
    const manager = createManager();
    const { source, addRule } = await annotatedRuleFixture(manager, true);
    addRule("en-GB", "fr");
    const target = new StringDocumentTarget();
    await manager.saveOntology(source, format, target);
    const loaded = await load(createManager(), target.toString(), format);
    const rules = [...loaded.getAxiomsByType("SWRLRule")];
    expect(rules).toHaveLength(1);
    expect(
      rules[0].annotations.map(({ value }) => value.language).sort(),
    ).toEqual(["en-gb", "fr"]);
  },
);

test.each(formats)(
  "an ambiguous predicate retains a rule annotation when the RDF reader resolves it as annotation in $key",
  async (format) => {
    const manager = createManager();
    const source = await load(
      manager,
      `Ontology(
        Declaration(DataProperty(<urn:example:tag>))
        Declaration(AnnotationProperty(<urn:example:tag>))
        DLSafeRule(Annotation(<urn:example:tag> "value") Body() Head())
      )`,
    );
    const target = new StringDocumentTarget();
    await manager.saveOntology(source, format, target);
    const loaded = await load(createManager(), target.toString(), format);
    expect(loaded.getAxiomCount()).toBe(source.getAxiomCount());
    for (const axiom of source.getAxioms()) {
      expect(loaded.containsAxiom(axiom)).toBe(true);
    }
  },
);

test.each(formats)(
  "shared variable IRIs and distinct rule annotations preserve both rules in $key",
  async (format) => {
    const manager = createManager();
    const source = await load(
      manager,
      `Ontology(
        Declaration(Class(<urn:example:Class>))
        Declaration(Class(<${SWRL_VOCABULARY.Variable}>))
        Declaration(Class(<${SWRL_VOCABULARY.Imp}>))
        Declaration(ObjectProperty(<urn:example:property>))
        Declaration(NamedIndividual(<urn:variable:item>))
        AnnotationAssertion(<http://www.w3.org/2000/01/rdf-schema#label> <urn:variable:item> "individual")
        DLSafeRule(Annotation(<urn:example:tag> "first")
          Body(ClassAtom(<urn:example:Class> Variable(<urn:variable:item>)))
          Head(ObjectPropertyAtom(<urn:example:property> Variable(<urn:variable:item>) Variable(<urn:other:item>))))
        DLSafeRule(Annotation(<urn:example:tag> "second")
          Body(ClassAtom(<urn:example:Class> Variable(<urn:variable:item>)))
          Head(ObjectPropertyAtom(<urn:example:property> Variable(<urn:variable:item>) Variable(<urn:other:item>))))
      )`,
    );
    const target = new StringDocumentTarget();
    await manager.saveOntology(source, format, target);
    const loaded = await load(createManager(), target.toString(), format);

    expect(loaded.getAxiomCount()).toBe(source.getAxiomCount());
    expect(loaded.getAxiomsByType("SWRLRule").size).toBe(2);
    for (const axiom of source.getAxioms()) {
      expect(loaded.containsAxiom(axiom)).toBe(true);
    }
  },
);

test.each(formats)(
  "imported property roles cannot silently change rule annotations in $key",
  async (format) => {
    for (const declaration of [
      `DataProperty(<${tagIri}>)`,
      `ObjectProperty(<${tagIri}>)`,
    ]) {
      const activity = [];
      const manager = createLibraryManager(declaration, activity);
      const ontology = await load(manager, ruleWithLibrary());
      expect(activity).toContainEqual(["load", libraryDocumentIri]);
      expect(manager.importsClosure(ontology)).toHaveLength(2);
      const beforeSave = [...activity];
      const target = new StringDocumentTarget();
      await expect(
        manager.saveOntology(ontology, format, target),
      ).rejects.toMatchObject({ reason: "ONTOLOGY_NOT_REPRESENTABLE" });
      expect(target.toString()).toBe("");
      let opened = false;
      const stream = new StreamDocumentTarget((chunks) => {
        opened = true;
        for (const chunk of chunks) void chunk;
      });
      // A same-profile foreign manager still saves using the owner's closure.
      await expect(
        createManager().saveOntology(ontology, format, stream),
      ).rejects.toMatchObject({ reason: "ONTOLOGY_NOT_REPRESENTABLE" });
      expect(opened).toBe(false);
      expect(activity).toEqual(beforeSave);
    }
  },
);

const tagRule = `DLSafeRule(Annotation(<${tagIri}> "value") Body() Head())`;
const superLink = `Declaration(ObjectProperty(<urn:example:super>)) SubObjectPropertyOf(<${tagIri}> <urn:example:super>)`;
const datatypeRule =
  "DLSafeRule(Body(ClassAtom(DataSomeValuesFrom(<urn:example:p> <urn:example:D>) Variable(<urn:example:x>))) Head())";
const datatypeDeclaration = "Declaration(Datatype(<urn:example:D>))";
// With or without the earlier label, Turtle emits the subproperty link
// before the superproperty declaration. RDF/XML visits the declaration first.
const storageCases = [
  [
    "imported use only",
    tagRule,
    `DataPropertyAssertion(<${tagIri}> <urn:example:s> "sample")`,
    [],
  ],
  [
    "imported declaration",
    tagRule,
    `Declaration(DataProperty(<${tagIri}>))`,
    [],
  ],
  ["empty import", tagRule, "", formats],
  [
    "earlier label",
    `AnnotationAssertion(rdfs:label <${tagIri}> "label") ${superLink} ${tagRule}`,
    undefined,
    [OWLDocumentFormats.TURTLE],
  ],
  [
    "no earlier label",
    `${superLink} ${tagRule}`,
    undefined,
    [OWLDocumentFormats.TURTLE],
  ],
  ["imported datatype", datatypeRule, datatypeDeclaration, formats],
  [
    "local datatype",
    `${datatypeDeclaration} ${datatypeRule}`,
    undefined,
    formats,
  ],
];

function expectSameContent(original, restored) {
  expect(restored.getOntologyID().equals(original.getOntologyID())).toBe(true);
  expect(restored.getAxiomCount()).toBe(original.getAxiomCount());
  for (const axiom of original.getAxioms())
    expect(restored.containsAxiom(axiom)).toBe(true);
  expect(
    [...restored.getImportsDeclarations()].map((d) => d.iri.value),
  ).toEqual([...original.getImportsDeclarations()].map((d) => d.iri.value));
  expect([...restored.getAnnotations()]).toEqual([]);
}

async function checkReadback(fresh, original, library, bytes, format) {
  for (const options of [{ format }, {}]) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    for (const input of [
      new StringDocumentSource(text, options),
      new StreamDocumentSource(function* () {
        for (let i = 0; i < bytes.length; i += 7)
          yield bytes.subarray(i, i + 7);
      }, options),
    ]) {
      const log = [];
      const receiver = fresh(log);
      const { ontology, documents } =
        await receiver.loadOntologyGraphFromOntologyDocument(
          input,
          receiver.getOntologyLoaderConfiguration().setStrict(false),
        );
      expectSameContent(original, ontology);
      const loaded = receiver.getOntologyFormat(ontology);
      expect(loaded.key).toBe(format.key);
      const metadata = loaded.getOntologyLoaderMetaData();
      expect(metadata.getUnparsedTriples()).toEqual([]);
      expect(metadata.getHeaderState()).toBe("PARSED_ONE_HEADER");
      expect(metadata.getTripleCount()).toBeGreaterThan(0);
      const closure = receiver.importsClosure(ontology);
      expect(closure).toHaveLength(library ? 2 : 1);
      if (library) {
        const imported = closure.find((o) => o !== ontology);
        expectSameContent(library, imported);
        expect(receiver.getOntology(imported.getOntologyID())).toBe(imported);
        expect(
          documents.find((d) => d.ontology === imported).context.documentIRI
            .value,
        ).toBe(libraryDocumentIri);
        expect(log.filter(([action]) => action === "load")).toEqual([
          ["load", libraryDocumentIri],
        ]);
      }
    }
  }
}

for (const [name, body, dependency, accepted] of storageCases)
  test.each(formats)(
    "SWRL emitted document with " + name + " in $key",
    async (format) => {
      const imported = dependency !== undefined;
      const fresh = (log) =>
        imported ? createLibraryWithBody(dependency, log) : createManager();
      const activity = [];
      const owner = fresh(activity);
      const text = `Ontology(<urn:example:root> ${imported ? `Import(<${libraryIri}>) ` : ""}${body})`;
      const original = await load(owner, text);
      const rules = [...original.getAxiomsByType("SWRLRule")];
      expect(rules).toHaveLength(1);
      if (body.includes(tagRule)) {
        expect(rules[0].annotations).toMatchObject([
          {
            property: { iri: { value: tagIri } },
            value: { lexicalForm: "value" },
          },
        ]);
      } else {
        expect(rules[0].annotations).toEqual([]);
        expect(rules[0].body).toMatchObject([
          {
            predicate: {
              kind: "OWLDataSomeValuesFrom",
              filler: { iri: { value: "urn:example:D" } },
            },
          },
        ]);
      }
      const library = owner
        .importsClosure(original)
        .find((o) => o !== original);
      expect(Boolean(library)).toBe(imported);
      if (imported) {
        expect(library.getAxiomCount()).toBe(dependency ? 1 : 0);
        expect(activity.filter(([action]) => action === "load")).toEqual([
          ["load", libraryDocumentIri],
        ]);
      }
      const before = [...activity];
      const foreignActivity = [];
      const model = [...original.getAxioms()].map((a) => a.toStructuralTuple());
      for (const writer of [
        owner,
        createLibraryWithBody("", foreignActivity),
      ]) {
        if (!accepted.includes(format))
          await expectNoPublication(writer, original, format);
        else {
          const target = new StringDocumentTarget();
          await writer.saveOntology(original, format, target);
          if (body.includes(superLink)) {
            const text = target.toString();
            const link = text.indexOf("subPropertyOf");
            expect(link).toBeGreaterThanOrEqual(0);
            expect(text.indexOf("ObjectProperty")).toBeGreaterThan(link);
          }
          const chunks = [];
          await writer.saveOntology(
            original,
            format,
            new StreamDocumentTarget(async (stream) => {
              for await (const part of stream) chunks.push(Buffer.from(part));
            }),
          );
          const bytes = Buffer.concat(chunks);
          expect(bytes.length).toBeGreaterThan(0);
          expect(bytes.equals(Buffer.from(target.toString(), "utf8"))).toBe(
            true,
          );
          await checkReadback(fresh, original, library, bytes, format);
        }
        expect(activity).toEqual(before);
        expect(foreignActivity).toEqual([]);
        expect(
          [...original.getAxioms()].map((a) => a.toStructuralTuple()),
        ).toEqual(model);
      }
    },
  );

// A declared superproperty supports the later subproperty axiom. The
// earlier rule visit still attaches the literal to the rule itself.
for (const imported of [false, true])
  test.each(formats)(
    (imported ? "imported" : "local") +
      " data superproperty preserves the rule and subproperty in $key",
    async (format) => {
      const activity = [];
      const declaration = `DataProperty(<${parentIri}>)`;
      const fresh = (log) =>
        imported ? createLibraryManager(declaration, log) : createManager();
      const owner = fresh(activity);
      const input = imported
        ? ruleWithLibrary(`SubDataPropertyOf(<${tagIri}> <${parentIri}>)`)
        : 'Ontology(Declaration(DataProperty(<urn:example:super>)) SubDataPropertyOf(<urn:example:tag> <urn:example:super>) DLSafeRule(Annotation(<urn:example:tag> "value") Body() Head()))';
      const original = await load(owner, input);
      const [rule] = original.getAxiomsByType("SWRLRule");
      expect(rule.annotations).toMatchObject([
        {
          property: { iri: { value: tagIri } },
          value: { lexicalForm: "value" },
        },
      ]);
      expect(original.getAxiomsByType("OWLSubDataPropertyOfAxiom").size).toBe(
        1,
      );
      expect(original.getAxiomCount()).toBe(imported ? 2 : 3);
      const before = [...activity];
      const target = new StringDocumentTarget();
      await owner.saveOntology(original, format, target);
      expect(target.toString()).not.toBe("");
      const chunks = [];
      await createManager().saveOntology(
        original,
        format,
        new StreamDocumentTarget(async (stream) => {
          for await (const chunk of stream) chunks.push(chunk);
        }),
      );
      expect(chunks.length).toBeGreaterThan(0);
      expect(activity).toEqual(before);
      for (const options of [{ format }, {}])
        for (const source of [
          new StringDocumentSource(target.toString(), options),
          new StreamDocumentSource(() => chunks, options),
        ]) {
          const reads = [];
          const receiver = fresh(reads);
          const loaded = await receiver.loadOntologyFromOntologyDocument(
            source,
            receiver.getOntologyLoaderConfiguration().setStrict(false),
          );
          expect(loaded.getOntologyID().ontologyIRI?.value).toBe(
            original.getOntologyID().ontologyIRI?.value,
          );
          expect(loaded.getAxiomCount()).toBe(original.getAxiomCount());
          for (const axiom of original.getAxioms())
            expect(loaded.containsAxiom(axiom)).toBe(true);
          expect([...loaded.getAnnotations()]).toEqual([]);
          expect(
            [...loaded.getImportsDeclarations()].map((d) => d.iri.value),
          ).toEqual(imported ? [libraryIri] : []);
          const closure = receiver.importsClosure(loaded);
          expect(closure).toHaveLength(imported ? 2 : 1);
          if (imported) {
            const library = closure.find((o) => o !== loaded);
            expect(library.getOntologyID().ontologyIRI.value).toBe(libraryIri);
            expect(library.getAxiomCount()).toBe(1);
            const [declared] = owner
              .importsClosure(original)
              .find((o) => o !== original)
              .getAxioms();
            expect(library.containsAxiom(declared)).toBe(true);
            expect(reads).toContainEqual(["load", libraryDocumentIri]);
          }
          const metadata = receiver
            .getOntologyFormat(loaded)
            .getOntologyLoaderMetaData();
          expect(metadata.getUnparsedTriples()).toEqual([]);
          expect(metadata.getGuessedDeclarations()).toEqual([]);
          expect(metadata.getTripleCount()).toBe(7);
        }
    },
  );

test.each(formats)(
  "the local annotation role can disambiguate an imported data property in $key",
  async (format) => {
    const activity = [];
    const declaration = `DataProperty(<${tagIri}>)`;
    const manager = createLibraryManager(declaration, activity);
    const source = await load(
      manager,
      ruleWithLibrary(`Declaration(AnnotationProperty(<${tagIri}>))`),
    );
    expect(activity).toContainEqual(["load", libraryDocumentIri]);
    const beforeSave = [...activity];
    const target = new StringDocumentTarget();
    await manager.saveOntology(source, format, target);
    expect(activity).toEqual(beforeSave);

    const fresh = createLibraryManager(declaration, []);
    const loaded = await load(fresh, target.toString(), format);
    expect(fresh.importsClosure(loaded)).toHaveLength(2);
    expect(loaded.getAxiomCount()).toBe(source.getAxiomCount());
    for (const axiom of source.getAxioms())
      expect(loaded.containsAxiom(axiom)).toBe(true);
  },
);

test("SWRL storage reads the imported revision without the public declaration getter", async () => {
  const manager = createLibraryManager(`DataProperty(<${tagIri}>)`, []);
  const ontology = await load(manager, ruleWithLibrary());
  const [, library] = manager.importsClosure(ontology);
  const original = OWLOntology.prototype.getAxiomsByType;
  let publicReads = 0;
  OWLOntology.prototype.getAxiomsByType = function (...args) {
    if (this === library) publicReads++;
    return original.apply(this, args);
  };
  try {
    await expect(
      manager.saveOntology(
        ontology,
        OWLDocumentFormats.TURTLE,
        new StringDocumentTarget(),
      ),
    ).rejects.toMatchObject({ reason: "ONTOLOGY_NOT_REPRESENTABLE" });
    expect(publicReads).toBe(0);
  } finally {
    OWLOntology.prototype.getAxiomsByType = original;
  }
});
