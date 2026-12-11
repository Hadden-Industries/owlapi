import { jest } from "@jest/globals";

import {
  OWLOntologyLoaderConfiguration,
  StreamDocumentSource,
  StringDocumentSource,
} from "../../../index.js";
import { OWLManager } from "../../../index.js";
import { IRI, OWLDataFactory } from "../../../model/index.js";
import { owlXmlDocuments } from "./streamDocument.js";

const OWL_NAMESPACE = "http://www.w3.org/2002/07/owl#";

const annotatedOntology = (doctype, literal) => `
  ${doctype}
  <Ontology xmlns="${OWL_NAMESPACE}" ontologyIRI="urn:test:entities">
    <Annotation>
      <AnnotationProperty IRI="urn:test:label"/>
      <Literal>${literal}</Literal>
    </Annotation>
  </Ontology>
`;

const configuration = (values) => new OWLOntologyLoaderConfiguration(values);

test("delivers a queued timer during a shallow wide OWL/XML operand list", async () => {
  const controller = new AbortController();
  const reason = new Error("cancel wide OWL/XML input");
  const realNow = performance.now.bind(performance);
  let elapsed = 0;
  const clock = jest
    .spyOn(performance, "now")
    .mockImplementation(() => elapsed);
  const dataFactory = new OWLDataFactory();
  const individual = jest.spyOn(dataFactory, "getOWLNamedIndividual");
  const bytes = new TextEncoder();
  let timer;
  const source = new StreamDocumentSource(
    function* () {
      yield bytes.encode(
        `<Ontology xmlns="${OWL_NAMESPACE}"><SubClassOf><Class IRI="urn:A"/><ObjectOneOf>`,
      );
      timer = setTimeout(() => controller.abort(reason), 0);
      const dueAt = realNow() + 3;
      while (realNow() < dueAt) {
        // Make the real host timer due before crossing the mocked work budget.
      }
      elapsed = 60;
      yield bytes.encode(
        Array.from(
          { length: 320 },
          (_, index) => `<NamedIndividual IRI="urn:i:${index}"/>`,
        ).join(""),
      );
      yield bytes.encode("</ObjectOneOf></SubClassOf></Ontology>");
    },
    { format: "owlxml" },
  );
  try {
    const manager = OWLManager.createOWLOntologyManager({ dataFactory });
    await expect(
      manager.loadOntologyFromOntologyDocument(source, {
        signal: controller.signal,
      }),
    ).rejects.toBe(reason);
    expect(individual).not.toHaveBeenCalled();
  } finally {
    clearTimeout(timer);
    individual.mockRestore();
    clock.mockRestore();
  }
});

test.each([
  [
    "n-ary properties",
    "getOWLObjectProperty",
    '<EquivalentObjectProperties><ObjectProperty IRI="urn:p"/><ObjectProperty IRI="urn:q"/></EquivalentObjectProperties>',
  ],
  [
    "HasKey properties",
    "getOWLObjectProperty",
    '<HasKey><Class IRI="urn:A"/><ObjectProperty IRI="urn:p"/><ObjectProperty IRI="urn:q"/></HasKey>',
  ],
  [
    "ObjectOneOf individuals",
    "getOWLNamedIndividual",
    '<SubClassOf><Class IRI="urn:A"/><ObjectOneOf><NamedIndividual IRI="urn:i"/><NamedIndividual IRI="urn:j"/></ObjectOneOf></SubClassOf>',
  ],
  [
    "DataOneOf values",
    "getOWLLiteral",
    '<DataPropertyRange><DataProperty IRI="urn:p"/><DataOneOf><Literal>A</Literal><Literal>B</Literal></DataOneOf></DataPropertyRange>',
  ],
  [
    "datatype facets",
    "getOWLLiteral",
    '<DataPropertyRange><DataProperty IRI="urn:p"/><DatatypeRestriction><Datatype IRI="http://www.w3.org/2001/XMLSchema#integer"/><FacetRestriction facet="http://www.w3.org/2001/XMLSchema#minInclusive"><Literal datatypeIRI="http://www.w3.org/2001/XMLSchema#integer">1</Literal></FacetRestriction><FacetRestriction facet="http://www.w3.org/2001/XMLSchema#maxInclusive"><Literal datatypeIRI="http://www.w3.org/2001/XMLSchema#integer">3</Literal></FacetRestriction></DatatypeRestriction></DataPropertyRange>',
  ],
])(
  "checks available cancellation between converted OWL/XML %s",
  async (_label, factoryMethod, markup) => {
    const dataFactory = new OWLDataFactory();
    const controller = new AbortController();
    const reason = new Error("cancel operand conversion");
    const create = dataFactory[factoryMethod].bind(dataFactory);
    const calls = jest
      .spyOn(dataFactory, factoryMethod)
      .mockImplementation((...args) => {
        controller.abort(reason);
        return create(...args);
      });
    try {
      const manager = OWLManager.createOWLOntologyManager({ dataFactory });
      const load = manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(
          `<Ontology xmlns="${OWL_NAMESPACE}">${markup}</Ontology>`,
          { format: "owlxml" },
        ),
        { signal: controller.signal },
      );
      await expect(load).rejects.toBe(reason);
      expect(calls).toHaveBeenCalledTimes(1);
    } finally {
      calls.mockRestore();
    }
  },
);

test("cooperates while reading adjacent OWL/XML Prefix elements", async () => {
  const count = 600;
  const prefixes = Array.from(
    { length: count },
    (_, index) => `<Prefix name="p${index}" IRI="urn:p${index}:"/>`,
  ).join("");
  const source = new StringDocumentSource(
    `<Ontology xmlns="${OWL_NAMESPACE}">${prefixes}</Ontology>`,
  );
  const controller = new AbortController();
  const reason = new Error("cancelled during Prefix declarations");
  let delivered = 0;
  const consume = async () => {
    for await (const frame of owlXmlDocuments(
      source,
      configuration({
        signal: controller.signal,
      }),
      {
        check: () => controller.signal.throwIfAborted(),
        cooperate: async () => controller.abort(reason),
      },
    )) {
      if (frame.element) delivered++;
    }
  };
  await expect(consume()).rejects.toBe(reason);
  expect(delivered).toBeGreaterThan(0);
  expect(delivered).toBeLessThan(count);
});

test("suppresses OWL/XML resource and tokenizer coordinates when sourceLocations is off", async () => {
  for (const [children, code] of [
    ["<Declaration/>", "RESOURCE_LIMIT_EXCEEDED"],
    ["<!-- unfinished", "XML_PARSE_ERROR"],
  ]) {
    const source = new StringDocumentSource(
      `<Ontology xmlns="${OWL_NAMESPACE}">\r\n${children}`,
      { format: "owlxml" },
    );
    const failure = await OWLManager.createOWLOntologyManager()
      .loadOntologyFromOntologyDocument(source, {
        sourceLocations: false,
        maxXmlNestingDepth: 1,
      })
      .catch((cause) => cause);
    expect(failure.code).toBe(code);
    for (const field of ["line", "column", "offset"])
      expect(failure).not.toHaveProperty(field);
    expect(failure.message).not.toMatch(/^\d+:\d+:/u);
  }
});

test("reports an expanded OWL/XML name limit at the document position", async () => {
  const markup = "<" + "n".repeat(1_001) + "/>";
  const root = `<Ontology xmlns="${OWL_NAMESPACE}">`;
  const text = `<!DOCTYPE Ontology [<!ENTITY item "${markup}">]>\n${root}\n  &item;\n</Ontology>`;
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const source = new StringDocumentSource(text, { format: "owlxml" });
  await expect(
    manager.loadOntologyFromOntologyDocument(source),
  ).rejects.toMatchObject({
    resource: "maxXmlNameCodeUnits",
    observed: 1_001,
    line: 3,
    column: 1_004,
    offset: ("\n" + root + "\n  ").length + 1_001,
  });
});

test.each([
  ["a valid default", "ok"],
  ["a malformed default", "&unfinished"],
])(
  "checks the authored OWL/XML DTD attribute name before %s",
  async (_name, value) => {
    const first = "<Declaration><Class IRI='urn:test:accepted'/></Declaration>";
    const root = `<Ontology xmlns="${OWL_NAMESPACE}">`;
    const longName = "a".repeat(1005);
    const declaration =
      `<!DOCTYPE Ontology [<!ENTITY first "${first}">` +
      `<!ATTLIST Declaration ${longName} CDATA "v" bad CDATA "${value}">]>`;
    const before = declaration + root + "&first;";
    const after = "<Declaration/></Ontology>";
    const encoder = new TextEncoder();
    const config = configuration({
      behaviorProfileId: "java-owlapi-5.5.1",
      sourceLocations: true,
    });
    for (const source of [
      new StringDocumentSource(before + after),
      new StreamDocumentSource(() => [
        encoder.encode(before),
        encoder.encode(after),
      ]),
    ]) {
      await expect(
        Array.fromAsync(
          owlXmlDocuments(source, config, {
            check() {},
            async cooperate() {},
          }),
        ),
      ).rejects.toMatchObject({
        resource: "maxXmlNameCodeUnits",
        limit: 1000,
        observed: longName.length,
      });
    }
  },
);

test("includes the prolog in the OWL/XML DTD attribute byte limit", async () => {
  const prolog = "\r\n<!--é-->\r\n";
  const value = "urn:ontology:authored";
  const doctype =
    '<!DOCTYPE Ontology [\n<!ENTITY iri "' +
    value +
    '"><!ATTLIST Ontology ontologyIRI CDATA #IMPLIED>]>';
  const attributeStart = '<Ontology ontologyIRI="';
  const text =
    prolog +
    doctype +
    attributeStart +
    `&iri;&unknown;" xmlns="${OWL_NAMESPACE}"/>`;
  const encoder = new TextEncoder();
  const observed = encoder.encode(
    prolog + "\n" + attributeStart + value,
  ).length;
  const options = { format: "owlxml" };
  const bytes = encoder.encode(text);
  for (const source of [
    new StringDocumentSource(text, options),
    new StreamDocumentSource(
      () => [bytes.subarray(0, 3), bytes.subarray(3)],
      options,
    ),
  ]) {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    await expect(
      manager.loadOntologyFromOntologyDocument(source, {
        maxExpandedXmlBytes: observed - 1,
      }),
    ).rejects.toMatchObject({
      resource: "maxExpandedXmlBytes",
      limit: observed - 1,
      observed,
    });
  }
});

test.each(["string", "split stream"])(
  "counts skipped no-DTD bytes before an entity lookup in a %s",
  async (mode) => {
    const beforeEscape =
      `<Ontology xmlns="${OWL_NAMESPACE}">` +
      "<Annotation><AnnotationProperty IRI='urn:test:label'/><Literal>" +
      "é" +
      "x".repeat(500);
    const preceding = beforeEscape + "&amp;</Literal></Annotation>";
    const attributePrefix = '<Declaration value="' + "a".repeat(300);
    const text = preceding + attributePrefix + '&missing;"/></Ontology>';
    const encoder = new TextEncoder();
    const bytes = encoder.encode(text);
    const split = encoder.encode(beforeEscape).length;
    const limit = encoder.encode(preceding).length + 3;
    const settings = configuration({
      behaviorProfileId: "java-owlapi-5.5.1",
      maxExpandedXmlBytes: limit,
    });
    const source =
      mode === "string"
        ? new StringDocumentSource(text)
        : new StreamDocumentSource(() => [
            bytes.subarray(0, split),
            bytes.subarray(split),
          ]);
    await expect(
      Array.fromAsync(
        owlXmlDocuments(source, settings, {
          check() {},
          async cooperate() {},
        }),
      ),
    ).rejects.toMatchObject({
      resource: "maxExpandedXmlBytes",
      limit,
      observed: encoder.encode(preceding + attributePrefix).length,
    });
  },
);

test.each(["Other", "Declaration"])(
  "checks earlier start-tag faults before a malformed reference with an ATTLIST for %s",
  async (declaredElement) => {
    const root = `<Ontology xmlns="${OWL_NAMESPACE}">`;
    const doctype = `<!DOCTYPE Ontology [<!ATTLIST ${declaredElement} title CDATA #IMPLIED>]>`;
    const cases = [
      {
        child: '<Declaration title="&bad "/>',
        settings: { maxXmlNestingDepth: 1 },
        error: {
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxXmlNestingDepth",
          limit: 1,
          observed: 2,
        },
      },
      {
        child: '<Declaration first="&#0;" title="&bad "/>',
        settings: {},
        error: {
          code: "XML_PARSE_ERROR",
          parserMessage: "Invalid character reference: &#0;",
        },
      },
      {
        child: '<Declaration title="&bad " later="text beyond the byte cap"/>',
        settings: { maxExpandedXmlBytes: root.length + 30 },
        error: {
          code: "XML_PARSE_ERROR",
          parserMessage: "Malformed reference",
        },
      },
    ];
    for (const { child, settings, error } of cases) {
      const source = new StringDocumentSource(
        doctype + root + child + "</Ontology>",
      );
      const seen = [];
      const consume = async () => {
        for await (const frame of owlXmlDocuments(
          source,
          configuration({
            behaviorProfileId: "java-owlapi-5.5.1",
            ...settings,
          }),
          { check() {}, async cooperate() {} },
        ))
          seen.push(frame);
      };
      await expect(consume()).rejects.toMatchObject(error);
      expect(seen).toHaveLength(1);
      expect(seen[0].root.name).toBe("Ontology");
    }
  },
);

const nestedClassExpression = (depth) => {
  let expression = '<Class IRI="urn:test:B"/>';
  for (let index = 0; index < depth; index += 1) {
    expression = `<ObjectComplementOf>${expression}</ObjectComplementOf>`;
  }
  return expression;
};

const nestedAnnotation = (depth) => {
  let annotation = `
    <Annotation>
      <AnnotationProperty IRI="urn:test:label"/>
      <Literal>leaf</Literal>
    </Annotation>
  `;
  for (let index = 1; index < depth; index += 1) {
    annotation = `
      <Annotation>
        ${annotation}
        <AnnotationProperty IRI="urn:test:label"/>
        <Literal>level-${index}</Literal>
      </Annotation>
    `;
  }
  return annotation;
};

describe("OWL/XML finite resource and security behavior", () => {
  it("expands bounded internal entities without enabling external resolution", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontology = await manager.loadOntologyFromOntologyDocument(
      annotatedOntology(
        `<!DOCTYPE Ontology [
          <!ENTITY inner "bounded &amp; safe">
          <!ENTITY outer "value: &inner;">
        ]>`,
        "&outer;",
      ),
    );

    expect([...ontology.getAnnotations()][0].value.lexicalForm).toBe(
      "value: bounded & safe",
    );
  });

  it("rejects external subsets and external entity declarations", async () => {
    const manager = OWLManager.createOWLOntologyManager();

    await expect(
      manager.loadOntologyFromOntologyDocument(
        annotatedOntology(
          '<!DOCTYPE Ontology SYSTEM "https://example.com/ontology.dtd">',
          "value",
        ),
      ),
    ).rejects.toMatchObject({
      code: "SECURITY_POLICY_VIOLATION",
      policy: "externalXmlSubset",
    });
    await expect(
      manager.loadOntologyFromOntologyDocument(
        annotatedOntology(
          '<!DOCTYPE Ontology [<!ENTITY remote SYSTEM "https://example.com/value">]>',
          "&remote;",
        ),
      ),
    ).rejects.toMatchObject({
      code: "SECURITY_POLICY_VIOLATION",
      policy: "externalXmlEntity",
    });
  });

  it("rejects parameter-entity references inside general entity values", async () => {
    const manager = OWLManager.createOWLOntologyManager();

    await expect(
      manager.loadOntologyFromOntologyDocument(
        annotatedOntology(
          '<!DOCTYPE Ontology [<!ENTITY payload "%parameter;">]>',
          "&payload;",
        ),
      ),
    ).rejects.toMatchObject({
      code: "SECURITY_POLICY_VIOLATION",
      policy: "xmlParameterEntity",
    });
  });

  it("rejects entity declarations whose names are not XML Names", async () => {
    const manager = OWLManager.createOWLOntologyManager();

    await expect(
      manager.loadOntologyFromOntologyDocument(
        annotatedOntology(
          '<!DOCTYPE Ontology [<!ENTITY 1invalid "value">]>',
          "&1invalid;",
        ),
      ),
    ).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
  });

  it("rejects a DOCTYPE name that is not an XML Name", async () => {
    const manager = OWLManager.createOWLOntologyManager();

    await expect(
      manager.loadOntologyFromOntologyDocument(
        annotatedOntology("<!DOCTYPE 1invalid>", "value"),
      ),
    ).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
  });

  it.each([
    {
      configuration: { maxEntityDeclarations: 1 },
      doctype: '<!DOCTYPE Ontology [<!ENTITY a "a"><!ENTITY b "b">]>',
      literal: "&a;",
      resource: "maxEntityDeclarations",
    },
    {
      configuration: { maxEntityReplacementLength: 4 },
      doctype: '<!DOCTYPE Ontology [<!ENTITY value "12345">]>',
      literal: "&value;",
      resource: "maxEntityReplacementLength",
    },
    {
      configuration: { maxEntityExpansionDepth: 1 },
      doctype:
        '<!DOCTYPE Ontology [<!ENTITY inner "value"><!ENTITY outer "&inner;">]>',
      literal: "&outer;",
      resource: "maxEntityExpansionDepth",
    },
    {
      configuration: { maxExpandedXmlBytes: 128 },
      doctype:
        '<!DOCTYPE Ontology [<!ENTITY value "01234567890123456789012345678901234567890123456789">]>',
      literal: "&value;&value;&value;&value;",
      resource: "maxExpandedXmlBytes",
    },
  ])(
    "enforces $resource",
    async ({ configuration, doctype, literal, resource }) => {
      const manager = OWLManager.createOWLOntologyManager();

      await expect(
        manager.loadOntologyFromOntologyDocument(
          annotatedOntology(doctype, literal),
          new OWLOntologyLoaderConfiguration(configuration),
        ),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource,
      });
    },
  );

  it("reports malformed XML and leaves manager state transactional", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontologyId = manager
      .getOWLDataFactory()
      .getOWLOntologyID(IRI.create("urn:test:transactional-xml"));

    await expect(
      manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(
          `<Ontology xmlns="${OWL_NAMESPACE}" ontologyIRI="urn:test:transactional-xml"><Declaration>`,
          { fileName: "broken.owx" },
        ),
        new OWLOntologyLoaderConfiguration({ format: "owlxml" }),
      ),
    ).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
    expect(manager.getOntology(ontologyId)).toBeUndefined();
  });

  it("enforces XML, axiom, blank-node, expression, and annotation ceilings", async () => {
    const manager = OWLManager.createOWLOntologyManager();

    const declaration = `<Ontology xmlns="${OWL_NAMESPACE}"><Declaration><Class IRI="urn:test:A"/></Declaration></Ontology>`;
    await expect(
      manager.loadOntologyFromOntologyDocument(
        declaration,
        configuration({ maxXmlNestingDepth: 3 }),
      ),
    ).resolves.toBeDefined();
    await expect(
      manager.loadOntologyFromOntologyDocument(
        declaration,
        configuration({ maxXmlNestingDepth: 2 }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      limit: 2,
      observed: 3,
      resource: "maxXmlNestingDepth",
    });

    await expect(
      manager.loadOntologyFromOntologyDocument(
        `<Ontology xmlns="${OWL_NAMESPACE}"><Declaration><Class IRI="urn:test:A"/></Declaration><Declaration><Class IRI="urn:test:B"/></Declaration></Ontology>`,
        configuration({ maxAxioms: 1 }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      limit: 1,
      resource: "maxAxioms",
    });
    await expect(
      manager.loadOntologyFromOntologyDocument(
        `<Ontology xmlns="${OWL_NAMESPACE}"><SameIndividual><AnonymousIndividual nodeID="one"/><AnonymousIndividual nodeID="two"/></SameIndividual></Ontology>`,
        configuration({ maxBlankNodes: 1 }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      limit: 1,
      resource: "maxBlankNodes",
    });

    const expressionDocument = (depth) => `
      <Ontology xmlns="${OWL_NAMESPACE}">
        <SubClassOf>
          <Class IRI="urn:test:A"/>
          ${nestedClassExpression(depth)}
        </SubClassOf>
      </Ontology>
    `;
    await expect(
      manager.loadOntologyFromOntologyDocument(
        expressionDocument(1),
        configuration({ maxExpressionDepth: 2 }),
      ),
    ).resolves.toBeDefined();
    await expect(
      manager.loadOntologyFromOntologyDocument(
        expressionDocument(2),
        configuration({ maxExpressionDepth: 2 }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      limit: 2,
      observed: 3,
      resource: "maxExpressionDepth",
    });

    const annotationDocument = (depth) => `
      <Ontology xmlns="${OWL_NAMESPACE}">
        ${nestedAnnotation(depth)}
      </Ontology>
    `;
    await expect(
      manager.loadOntologyFromOntologyDocument(
        annotationDocument(2),
        configuration({ maxAnnotationDepth: 2 }),
      ),
    ).resolves.toBeDefined();
    await expect(
      manager.loadOntologyFromOntologyDocument(
        annotationDocument(3),
        configuration({ maxAnnotationDepth: 2 }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      limit: 2,
      observed: 3,
      resource: "maxAnnotationDepth",
    });
  });

  it("enforces the configured parse timeout", async () => {
    const manager = OWLManager.createOWLOntologyManager();

    await expect(
      manager.loadOntologyFromOntologyDocument(
        `<Ontology xmlns="${OWL_NAMESPACE}"/>`,
        configuration({ timeoutMs: 0 }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      limit: 0,
      resource: "timeoutMs",
    });
  });

  it("cooperatively yields so an in-flight parse can be aborted", async () => {
    class CountingDataFactory extends OWLDataFactory {
      declarationsCreated = 0;

      getOWLDeclarationAxiom(...arguments_) {
        this.declarationsCreated += 1;
        return super.getOWLDeclarationAxiom(...arguments_);
      }
    }

    const dataFactory = new CountingDataFactory();
    const manager = OWLManager.createOWLOntologyManager({ dataFactory });
    const controller = new AbortController();
    const declarations = Array.from(
      { length: 25_000 },
      (_, index) =>
        `<Declaration><Class IRI="urn:test:C${index}"/></Declaration>`,
    ).join("\n");
    const loading = manager.loadOntologyFromOntologyDocument(
      `<Ontology xmlns="${OWL_NAMESPACE}">${declarations}</Ontology>`,
      configuration({ signal: controller.signal, timeoutMs: 30_000 }),
    );
    queueMicrotask(() => controller.abort());

    await expect(loading).rejects.toMatchObject({ name: "AbortError" });
    expect(dataFactory.declarationsCreated).toBeLessThan(25_000);
  });
});
