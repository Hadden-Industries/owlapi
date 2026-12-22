import { afterAll, expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
import { withDocumentBlankNodeName } from "../rdfjs/dataModel.js";
import { RDF_VOCABULARY as rdf } from "../rdfjs/vocabulary.js";

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
afterAll(() => jest.unstable_unmockModule(seam));
const { OWLDataFactory, OWLOntologyLoaderConfiguration, StringDocumentSource } =
  await import("../../index.js");
const { createTurtleSyntaxAdapter } =
  await import("../parsing/rdf/n3SyntaxAdapter.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { JavaRdfLists } = await import("./javaRdfLists.js");
const { rdfDataFactory: factory, rdfDatasetFactory } =
  await import("../rdfjs/environment.js");
const java = { behaviorProfileId: "java-owlapi-5.5.1" };

test("resource probes leave literals available and consume only their own link", () => {
  const index = new JavaRdfLists();
  const cell = { term: factory.blankNode("cell") };
  const member = { term: factory.namedNode("urn:p") };
  const nil = { term: factory.namedNode(rdf.nil) };
  const literal = { term: factory.literal("value") };
  function add(predicate, object) {
    index.add({
      subject: cell,
      predicate: { term: factory.namedNode(predicate) },
      object,
      quad: factory.quad(cell.term, factory.namedNode(predicate), object.term),
    });
  }
  add(rdf.first, member);
  add(rdf.first, literal);
  add(rdf.rest, nil);
  add(rdf.rest, literal);
  expect(index.firstResource(cell)).toBe(member);
  expect(index.firstResource(cell, true)).toBe(member);
  expect(index.firstResource(cell)).toBeUndefined();
  expect(index.firstLiteral(cell)).toBe(literal);
  expect(index.restResource(cell)).toBe(nil);
  expect(index.restResource(cell, true)).toBe(nil);
  expect(index.restResource(cell)).toBeUndefined();
  expect(index.restLiteral(cell)).toBe(literal);
  expect(index.firstLiteral(cell)).toBe(literal);
});

function listFixture({
  generated = false,
  rioTurtle = false,
  supplied = false,
} = {}) {
  const head = {
    term: withDocumentBlankNodeName(factory.blankNode("h"), "h", generated),
  };
  const tail = {
    term: withDocumentBlankNodeName(factory.blankNode("t"), "t", true),
  };
  const nil = { term: factory.namedNode(rdf.nil) };
  const member = { term: factory.namedNode("urn:p") };
  const literal = { term: factory.literal("note") };
  const limits = {
    checkRdfListLength: jest.fn(),
    checkExpressionDepth: jest.fn(),
    requireListArity: jest.fn(),
  };
  const index = new JavaRdfLists({
    rioTurtle,
    read: { javaEventSource: supplied ? "iteration" : "parser" },
    execution: { cooperate: () => undefined },
    limits,
  });
  function add(subject, predicate, object) {
    const quad = factory.quad(
      subject.term,
      factory.namedNode(predicate),
      object.term,
    );
    index.add({ subject, predicate: { term: quad.predicate }, object, quad });
  }
  add(head, rdf.first, member);
  add(head, rdf.rest, tail);
  add(tail, rdf.first, literal);
  add(tail, rdf.rest, nil);
  return { index, add, head, tail, member, literal, limits };
}

test.each([
  ["native authored", {}],
  ["automatic Rio", { generated: true, rioTurtle: true }],
  ["supplied", { generated: true, supplied: true }],
])(
  "%s shares a completed head across decoders without replaying effects",
  async (_, options) => {
    const { index, head, tail, member, literal } = listFixture(options);
    const first = await index.readList(head, async (item) => {
      if (item === member) {
        expect(index.firstResource(head)).toBeUndefined();
        expect(index.restResource(head)).toBe(tail);
        expect(index.sharedList(head)).toBeUndefined();
        return "translated";
      }
      expect(item).toBe(literal);
      expect(index.firstLiteral(tail)).toBe(literal);
    });
    expect(first).toEqual({
      members: ["translated"],
      physicalCount: 2,
      firstOmittedLiteral: { cell: tail, position: 2, preceding: 1 },
    });
    expect(index.restResource(head)).toBeUndefined();
    expect(index.restResource(tail)).toBeUndefined();
    expect(index.firstLiteral(tail)).toBe(literal);
    expect(index.sharedList(tail)).toBeUndefined();
    const other = jest.fn();
    expect(await index.readList(head, other)).toBe(first);
    expect(other).not.toHaveBeenCalled();
  },
);

test("a cached property chain still owes inverse depth and retained arity", async () => {
  const { index, head, limits } = listFixture();
  const members = [
    { kind: "OWLObjectProperty" },
    { kind: "OWLObjectInverseOf" },
  ];
  const decode = jest.fn();
  index.rememberList(head, { members, physicalCount: 2 });
  expect(await index.readChain(head, decode)).toBe(members);
  expect(decode).not.toHaveBeenCalled();
  expect(
    limits.checkExpressionDepth.mock.calls.map(([, depth]) => depth),
  ).toEqual([1, 1, 2]);
  expect(limits.requireListArity).toHaveBeenCalledWith(
    members,
    2,
    expect.any(String),
  );
});

test("an incompatible translated list cannot silently retype its members as a chain", async () => {
  const { index, head } = listFixture();
  const decode = jest.fn();
  await index.readList(head, () => ({ kind: "OWLDataProperty" }));
  await expect(index.readChain(head, decode)).rejects.toMatchObject({
    code: "OWL_SYNTAX_ERROR",
  });
  expect(decode).not.toHaveBeenCalled();
});

test("native generated heads reread only surviving links, independently of physical checks", async () => {
  const { index, add, head, tail, member, literal } = listFixture({
    generated: true,
  });
  const admitted = index.admittedCell(head);
  const decode = (item) => item.term.value;
  expect((await index.readList(head, decode)).members).toEqual([
    "urn:p",
    "note",
  ]);
  expect(index.sharedList(head)).toBeUndefined();
  expect(index.admittedCell(head)).toBe(admitted);
  index.checkCell(tail);
  expect((await index.readList(head, decode)).members).toEqual([]);
  expect(index.firstLiteral(tail)).toBe(literal);
  await expect(index.readList(tail, decode)).rejects.toMatchObject({
    code: "OWL_SYNTAX_ERROR",
    message: "Shared or crossed RDF list tails are not allowed",
  });
  add(head, rdf.first, member);
  add(head, rdf.rest, tail);
  expect((await index.readList(head, decode)).members).toEqual([
    "urn:p",
    "note",
  ]);
  add(head, rdf.first, literal);
  expect(() => index.validateAdmittedCell(admitted)).toThrow(
    "Expected exactly one RDF triple",
  );
  await expect(index.readList(head, decode)).rejects.toMatchObject({
    predicate: rdf.first,
    observed: 2,
  });
});

test("a failed decoder leaves rest live and does not publish an incomplete list", async () => {
  const { index, head, tail } = listFixture();
  const reason = new Error("cancelled");
  await expect(
    index.readList(head, () => {
      throw reason;
    }),
  ).rejects.toBe(reason);
  expect(index.sharedList(head)).toBeUndefined();
  expect(index.firstResource(head)).toBeUndefined();
  expect(index.restResource(head)).toBe(tail);
});

async function load(body, options = {}, foreign = false, legacy = false) {
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    parsingMode: "compatible",
    maxRdfListLength: 2,
    ...options,
  });
  const source = new StringDocumentSource(
    prefixes +
      (legacy
        ? ":p a owl:ObjectProperty . :s owl:propertyChain "
        : ":z owl:propertyChainAxiom ") +
      body,
  );
  const { dataset } = await createTurtleSyntaxAdapter().parse(
    source,
    configuration,
  );
  try {
    expect(dataset.capturesJavaOccurrences).toBe(true);
    const dataFactory = new OWLDataFactory(java);
    const graph = foreign ? rdfDatasetFactory.dataset([...dataset]) : dataset;
    return await new RdfToOwlTranslator({ dataFactory }).translate(graph, {
      configuration,
    });
  } finally {
    dataset.release();
  }
}

test.each([
  ['(:q "note" :r)', ["q", "r"]],
  ['("note" :r :q)', ["r", "q"]],
])(
  "legacy chain retains resource order and charges every cell in %s",
  async (list, order) => {
    const body = list + "; rdfs:subPropertyOf :p .";
    await expect(
      load(body, { maxRdfListLength: 2 }, false, true),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxRdfListLength",
      observed: 3,
      limit: 2,
    });
    const { ontology, context } = await load(
      body,
      { maxRdfListLength: 3 },
      false,
      true,
    );
    const [chain] = ontology.getAxiomsByType("OWLSubPropertyChainOfAxiom");
    expect(chain.chain.map(({ iri }) => iri.value)).toEqual(
      order.map((name) => "urn:roles:" + name),
    );
    expect(chain.superProperty.iri.value).toBe("urn:roles:p");
    expect(context.loaderMetaData.getUnparsedTriples()).toEqual([]);
  },
);

test.each([
  ['(:q "note"); rdfs:subPropertyOf :p .', "requires at least 2"],
  [
    "[rdf:first :q]; rdfs:subPropertyOf :p .",
    "Expected exactly one RDF triple",
  ],
])(
  "legacy chain retains physical and semantic checks for %s",
  async (body, message) => {
    await expect(load(body, {}, false, true)).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      message: expect.stringContaining(message),
    });
  },
);

const pair = (tail) => `[rdf:first :q; rdf:rest [${tail}]] .`;
const draft = "http://www.w3.org/2006/12/owl2#";
for (const foreign of [false, true]) {
  const graph = foreign ? "DatasetCore" : "compact";
  test.each([
    [`rdf:first :p; <${draft}first> :p; rdf:rest rdf:nil`, rdf.first, 2],
    [`rdf:first :p; <${draft}rest> rdf:nil; rdf:rest rdf:nil`, rdf.rest, 2],
    [`rdf:first :p; <${draft}first> :p,:r; rdf:rest rdf:nil`, rdf.first, 3],
    [
      `rdf:first "same"; <${draft}first> "same"; rdf:rest rdf:nil`,
      rdf.first,
      2,
    ],
  ])(
    graph + " counts original predicates and objects for %s",
    async (tail, predicate, observed) => {
      await expect(load(pair(tail), {}, foreign)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate,
        observed,
      });
    },
  );
  test(graph + " accepts repeated identical draft links", async () => {
    const { ontology, context } = await load(
      pair(`<${draft}first> :p,:p; <${draft}rest> rdf:nil,rdf:nil`),
      {},
      foreign,
    );
    expect(ontology.getAxiomsByType("OWLSubPropertyChainOfAxiom").size).toBe(1);
    expect(context.loaderMetaData.getUnparsedTriples()).toEqual([]);
  });
}
test.each([
  ["rdf:first :p", rdf.rest, 0],
  ["rdf:rest rdf:nil", rdf.first, 0],
  ["rdf:first :p,:p,:r; rdf:rest rdf:nil", rdf.first, 2],
  ['rdf:first :p,"p"; rdf:rest rdf:nil', rdf.first, 2],
  [
    'rdf:first "1"^^xsd:boolean,"true"^^xsd:boolean; rdf:rest rdf:nil',
    rdf.first,
    2,
  ],
  ["rdf:first :p; rdf:rest rdf:nil,:end", rdf.rest, 2],
  ['rdf:first :p; rdf:rest :end,"end",rdf:nil', rdf.rest, 3],
])("validates the distinct links in %s", async (tail, predicate, observed) => {
  await expect(load(pair(tail))).rejects.toMatchObject({
    code: "OWL_SYNTAX_ERROR",
    message: "Expected exactly one RDF triple for " + predicate,
    predicate,
    observed,
  });
});

const invalidNode =
  "An RDF collection must terminate in rdf:nil and use blank list nodes";
test.each([
  [
    "_:h . _:h rdf:first :q; rdf:rest [rdf:first :p; rdf:rest _:h] .",
    "Cyclic RDF list",
  ],
  [
    pair('rdf:first "p"; rdf:rest rdf:nil'),
    "Invalid RDF term for an object property expression",
  ],
  [pair('rdf:first :p; rdf:rest "end"'), invalidNode],
  [":end .", invalidNode],
  [pair("rdf:first :p; rdf:rest :end") + " :end rdf:first :r .", invalidNode],
])("rejects malformed property chain %s", async (body, message) => {
  await expect(load(body)).rejects.toMatchObject({
    code: "OWL_SYNTAX_ERROR",
    message,
  });
});

test.each([
  ["rdf:first :p,:p; rdf:rest rdf:nil,rdf:nil", true, false],
  ["rdf:first :p; rdf:rest :end", true, true],
  ["rdf:first :p; rdf:rest :end", false, false],
])(
  "a two-member chain at its exact limit with %s and warnings %s",
  async (tail, collectWarnings, warn) => {
    const { ontology, context } = await load(pair(tail), { collectWarnings });
    const property = (name) => [
      "OWLObjectProperty",
      ["IRI", "urn:roles:" + name],
    ];
    expect([...ontology.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
      [
        [
          "OWLSubPropertyChainOfAxiom",
          [property("q"), property("p")],
          property("z"),
          [],
        ],
      ],
    );
    expect(context.loaderMetaData.getUnparsedTriples()).toEqual([]);
    expect(
      context.diagnostics.filter(
        (d) => d.code === "RDF_LIST_NON_NIL_TERMINATOR",
      ),
    ).toEqual(
      warn
        ? [
            {
              code: "RDF_LIST_NON_NIL_TERMINATOR",
              message:
                "A legacy RDF list ended at an unstructured IRI instead of rdf:nil",
              severity: "warning",
              terminator: "urn:roles:end",
            },
          ]
        : [],
    );
  },
);

test("a borrowed chain rejects a literal omitted by its first reader", async () => {
  const { index, head, member, limits } = listFixture();
  await index.readList(head, (item) =>
    item === member ? { kind: "OWLObjectProperty" } : undefined,
  );
  const decode = jest.fn();
  await expect(index.readChain(head, decode)).rejects.toThrow(
    "Invalid RDF term for an object property expression",
  );
  expect(decode).not.toHaveBeenCalled();
  expect(
    limits.checkExpressionDepth.mock.calls.map(([, depth]) => depth),
  ).toEqual([1, 1]);
  expect(limits.requireListArity).not.toHaveBeenCalled();
});
