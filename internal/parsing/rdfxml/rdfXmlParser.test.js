import { expect, test } from "@jest/globals";
import { RdfXmlParser as StockRdfXmlParser } from "rdfxml-streaming-parser";
import { datasetsAreIsomorphic } from "../../../util/rdf-dataset-isomorphism.mjs";
import { DataFactory } from "../../rdfjs/dataModel.js";
import { rdfDataFactory, rdfDatasetFactory } from "../../rdfjs/environment.js";
import { XmlChunkTokens } from "../xml/xmlChunkTokens.js";
import { RdfXmlParser, resolveRdfXmlIri } from "./rdfXmlParser.js";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const head =
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:ex="http://example.org/" xml:base="http://example.org/doc">';
const document = (body) => `${head}${body}</rdf:RDF>`;

const parse = (Parser, text, options = {}) =>
  new Promise((resolve, reject) => {
    const quads = [];
    const parser = new Parser({
      dataFactory: rdfDataFactory,
      baseIRI: "http://example.org/base",
      validateUri: true,
      ...options,
    });
    parser.on("data", (quad) => quads.push(quad));
    parser.once("error", reject);
    parser.once("end", () => resolve(quads));
    parser.write(text);
    parser.end();
    // The stock parser is a stream and must be read for "end" to fire.
    parser.resume?.();
  });

test.each([false, true])(
  "keeps authored and anonymous people separate (authored first: %s)",
  async (authoredFirst) => {
    const authored =
      '<rdf:Description rdf:nodeID="b2"><ex:name>Ann</ex:name></rdf:Description>';
    const anonymous =
      "<rdf:Description><ex:name>Jo</ex:name></rdf:Description>";
    const reference =
      '<rdf:Description rdf:nodeID="b2"><ex:role>Editor</ex:role></rdf:Description>';
    const body = authoredFirst ? authored + anonymous : anonymous + authored;
    const quads = await parse(RdfXmlParser, document(body + reference), {
      dataFactory: new DataFactory(),
    });

    const people = Object.fromEntries(
      quads.map(({ object, subject }) => [object.value, subject]),
    );
    expect(Object.keys(people).sort()).toEqual(["Ann", "Editor", "Jo"]);
    expect(people.Ann.termType).toBe("BlankNode");
    expect(people.Jo.termType).toBe("BlankNode");
    expect(people.Ann.equals(people.Editor)).toBe(true);
    expect(people.Ann.equals(people.Jo)).toBe(false);
  },
);

// The stock parser returns raw XML literal markup. Compare its literal
// datatype here and check the native parser's canonical value separately.
const comparable = (quads) =>
  rdfDatasetFactory.dataset(
    quads.map((quad) =>
      quad.object.termType === "Literal" &&
      quad.object.datatype.value === `${RDF}XMLLiteral`
        ? rdfDataFactory.quad(
            quad.subject,
            quad.predicate,
            rdfDataFactory.literal("XML", quad.object.datatype),
          )
        : quad,
    ),
  );

const shared = {
  typedNodeWithAttributes:
    '<ex:Person rdf:about="#alice" ex:name="Alice" xml:lang="EN"><ex:age rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">30</ex:age></ex:Person>',
  nestedNodes:
    '<rdf:Description rdf:about="a"><ex:knows><ex:Person><ex:name>Bob</ex:name></ex:Person></ex:knows></rdf:Description>',
  resourceWithAttributes:
    '<rdf:Description rdf:about="a"><ex:link rdf:resource="b" ex:label="B"/></rdf:Description>',
  nodeIds:
    '<rdf:Description rdf:nodeID="n1"><ex:p rdf:nodeID="n2"/></rdf:Description><rdf:Description rdf:nodeID="n2"><ex:q>v</ex:q></rdf:Description>',
  parseTypeResource:
    '<rdf:Description rdf:about="a"><ex:address rdf:parseType="Resource"><ex:city>Paris</ex:city><ex:zip>75001</ex:zip></ex:address></rdf:Description>',
  collection:
    '<rdf:Description rdf:about="a"><ex:list rdf:parseType="Collection"><rdf:Description rdf:about="x"/><ex:Thing/><rdf:Description rdf:about="z"/></ex:list></rdf:Description>',
  emptyCollection:
    '<rdf:Description rdf:about="a"><ex:list rdf:parseType="Collection"/></rdf:Description>',
  listItems:
    '<rdf:Seq rdf:about="s"><rdf:li>one</rdf:li><rdf:li rdf:resource="two"/><rdf:li>three</rdf:li></rdf:Seq>',
  literals:
    '<rdf:Description rdf:about="a"><ex:empty/><ex:blank>  </ex:blank><ex:refs>&lt;&amp;&#65;</ex:refs><ex:cdata><![CDATA[<b>]]></ex:cdata><ex:lang xml:lang="fr">oui</ex:lang></rdf:Description>',
  reifiedLiteral:
    '<rdf:Description rdf:about="a"><ex:p rdf:ID="stmt">v</ex:p></rdf:Description>',
  subjectId:
    '<rdf:Description rdf:ID="local" xml:base="http://example.org/other"><ex:p rdf:resource="#frag"/></rdf:Description>',
  attributeOnlyProperty:
    '<rdf:Description rdf:about="a"><ex:p ex:q="v" ex:r="w"/></rdf:Description>',
  xmlLiteral:
    '<rdf:Description rdf:about="a"><ex:p rdf:parseType="Literal"><b xmlns="urn:x:">bold</b> text</ex:p></rdf:Description>',
  explicitType:
    '<rdf:Description rdf:about="a" rdf:type="http://example.org/T" ex:p="v"/>',
};

test.each(Object.entries(shared))(
  "matches the earlier parser on %s",
  async (name, body) => {
    const text = document(body);
    const ours = await parse(RdfXmlParser, text);
    const theirs = await parse(StockRdfXmlParser, text);
    expect(ours).toHaveLength(theirs.length);
    expect(datasetsAreIsomorphic(comparable(ours), comparable(theirs))).toBe(
      true,
    );
  },
);

test("reads preparation tokens exactly like text", async () => {
  const text = document(Object.values(shared).join(""));
  const quads = [];
  const parser = new RdfXmlParser({ dataFactory: rdfDataFactory });
  parser.on("data", (quad) => quads.push(quad));
  parser.writeTokens([...new XmlChunkTokens().read(text, true)]);
  parser.end();
  const fromText = await parse(RdfXmlParser, text);
  expect(datasetsAreIsomorphic(comparable(quads), comparable(fromText))).toBe(
    true,
  );
});

const values = (quads, predicate) =>
  quads
    .filter((quad) => quad.predicate.value === predicate)
    .map((quad) => quad.object.value);

test("interprets an authored node root at its own position and XML depth", async () => {
  const text = [
    '<?xml version="1.0"?>',
    `  <rdf:Description xmlns:rdf="${RDF}" xmlns:ex="http://example.org/" rdf:about="subject">`,
    '    <ex:p rdf:resource="object"/>',
    "  </rdf:Description>",
  ].join("\n");
  const roots = [];
  const quads = await parse(RdfXmlParser, text, {
    xmlOptions: { maxXmlNestingDepth: 2 },
    onRoot: (frame) => roots.push(frame),
  });
  expect(roots).toEqual([
    expect.objectContaining({
      name: "rdf:Description",
      line: 2,
      column: 3,
      attributes: [
        expect.objectContaining({ name: "rdf:about", value: "subject" }),
      ],
    }),
  ]);
  expect(quads).toEqual([
    rdfDataFactory.quad(
      rdfDataFactory.namedNode("http://example.org/subject"),
      rdfDataFactory.namedNode("http://example.org/p"),
      rdfDataFactory.namedNode("http://example.org/object"),
    ),
  ]);
  await expect(
    parse(RdfXmlParser, text, {
      xmlOptions: { maxXmlNestingDepth: 1 },
    }),
  ).rejects.toMatchObject({
    code: "RESOURCE_LIMIT_EXCEEDED",
    resource: "maxXmlNestingDepth",
    limit: 1,
    observed: 2,
    line: 3,
    column: 5,
  });
});

test("canonicalizes parseType fragments while preserving explicit XMLLiteral lexical values", async () => {
  const quads = await parse(
    RdfXmlParser,
    document(
      `<rdf:Description rdf:about="a" rdf:version="1.2">
        <ex:p rdf:parseType="Triple">before<ex:child z="last" a="first"/><!--keep--><?process   value?>after</ex:p>
        <ex:q rdf:datatype="${RDF}XMLLiteral"><![CDATA[<ex:child z="last" a="first"/>]]></ex:q>
      </rdf:Description>`,
    ),
  );
  expect(
    quads.map(({ predicate, object }) => [
      predicate.value,
      object.datatype?.value,
      object.value,
    ]),
  ).toEqual([
    [
      "http://example.org/p",
      `${RDF}XMLLiteral`,
      'before<ex:child xmlns:ex="http://example.org/" a="first" z="last"></ex:child><!--keep--><?process value?>after',
    ],
    [
      "http://example.org/q",
      `${RDF}XMLLiteral`,
      '<ex:child z="last" a="first"/>',
    ],
  ]);
});

test("joins text that a comment interrupts", async () => {
  const quads = await parse(
    RdfXmlParser,
    document(
      '<rdf:Description rdf:about="a"><ex:p>one<!-- x -->two</ex:p></rdf:Description>',
    ),
  );
  expect(values(quads, "http://example.org/p")).toEqual(["onetwo"]);
});

test("resolves a property element's references against its own xml:base", async () => {
  const quads = await parse(
    RdfXmlParser,
    document(
      '<rdf:Description rdf:about="a"><ex:p xml:base="http://other.example/dir/" rdf:resource="b"/></rdf:Description>',
    ),
  );
  expect(values(quads, "http://example.org/p")).toEqual([
    "http://other.example/dir/b",
  ]);
});

test("reuses admitted named nodes across relative and absolute references", async () => {
  const quads = await parse(
    RdfXmlParser,
    document(
      `<rdf:Description rdf:about="directory">
        <ex:p xml:base="http://example.org/first/" rdf:resource="alice"/>
        <ex:p xml:base="http://example.org/first/" rdf:resource="alice"/>
        <ex:p xml:base="http://example.org/second/" rdf:resource="alice"/>
        <ex:p rdf:resource="http://example.org/first/alice"/>
      </rdf:Description>`,
    ),
  );
  const objects = quads.map(({ object }) => object);
  expect(objects.map(({ value }) => value)).toEqual([
    "http://example.org/first/alice",
    "http://example.org/first/alice",
    "http://example.org/second/alice",
    "http://example.org/first/alice",
  ]);
  expect(objects[0]).toBe(objects[1]);
  expect(objects[0]).toBe(objects[3]);
});

const firstPredicate = "http://example.org/first";
const secondPredicate = "http://example.org/second";
const aliases = document(
  `<rdf:Description xmlns:alias="http://example.org/">
    <ex:first>Alpha</ex:first><ex:second>Beta</ex:second>
    <alias:first>Gamma</alias:first><alias:second>Delta</alias:second>
  </rdf:Description>`,
);

test.each([
  ["entry", { entries: 1 }],
  ["retained text", { codeUnits: firstPredicate.length }],
])(
  "resolves predicate aliases at the named-node cache %s limit",
  async (_kind, cacheLimits) => {
    const predicateTerms = async (options) =>
      (await parse(RdfXmlParser, aliases, options)).map(
        ({ predicate }) => predicate,
      );
    const control = await predicateTerms();
    const bounded = await predicateTerms({ cacheLimits });
    expect(bounded).toEqual(control);
    expect(bounded.map(({ value }) => value)).toEqual([
      firstPredicate,
      secondPredicate,
      firstPredicate,
      secondPredicate,
    ]);
    expect(control[1]).toBe(control[3]);
    expect(bounded[0]).toBe(bounded[2]);
    expect(bounded[1]).not.toBe(bounded[3]);
  },
);

const firstReference = "http://example.org/one";
const secondReference = "http://example.org/two";
const firstResolutionCodeUnits =
  "http://example.org/doc".length + "one".length + firstReference.length;
const references = document(
  `<rdf:Description>
    <ex:p>Alpha</ex:p><ex:q>Beta</ex:q>
    <ex:p rdf:resource="one"/><ex:p rdf:resource="two"/>
    <ex:p rdf:resource="one"/><ex:p rdf:resource="two"/>
  </rdf:Description>`,
);

test.each([
  ["entry", { entries: 2 }],
  ["retained text", { codeUnits: firstResolutionCodeUnits }],
])(
  "resolves repeated IRIs at the resolution cache %s limit",
  async (_kind, cacheLimits) => {
    // The predicates leave too little named-node cache space for either object.
    const objectTerms = async (options) =>
      (await parse(RdfXmlParser, references, options))
        .map(({ object }) => object)
        .filter(({ termType }) => termType === "NamedNode");
    const control = await objectTerms();
    const bounded = await objectTerms({ cacheLimits });
    expect(bounded).toEqual(control);
    expect(bounded.map(({ value }) => value)).toEqual([
      firstReference,
      secondReference,
      firstReference,
      secondReference,
    ]);
    expect(control[1]).toBe(control[3]);
    expect(bounded[0]).toBe(bounded[2]);
    expect(bounded[1]).not.toBe(bounded[3]);
  },
);

test("tracks duplicate RDF IDs with no optional cache entries", async () => {
  const cacheLimits = { entries: 0, codeUnits: 0 };
  const node = (id) =>
    `<rdf:Description rdf:ID="${id}"><ex:p>Label</ex:p></rdf:Description>`;
  await expect(
    parse(RdfXmlParser, document(node("one") + node("two")), { cacheLimits }),
  ).resolves.toHaveLength(2);
  await expect(
    parse(RdfXmlParser, document(node("one") + node("one")), { cacheLimits }),
  ).rejects.toThrow(
    "Found multiple occurrences of rdf:ID='http://example.org/doc#one'.",
  );
});

test("reifies only the statement that a property element's rdf:ID names", async () => {
  const quads = await parse(
    RdfXmlParser,
    document(
      '<rdf:Description rdf:about="a"><ex:p rdf:ID="s"><ex:T ex:q="v"/></ex:p></rdf:Description>',
    ),
  );
  const statement = "http://example.org/doc#s";
  expect(
    quads
      .filter((quad) => quad.subject.value === statement)
      .map((quad) => quad.predicate.value.slice(RDF.length))
      .sort(),
  ).toEqual(["object", "predicate", "subject", "type"]);
  expect(values(quads, `${RDF}predicate`)).toEqual(["http://example.org/p"]);
});

const rejection = async (text, options) => {
  try {
    await parse(RdfXmlParser, text, options);
  } catch (error) {
    return error.message;
  }
  throw new Error("Invalid RDF/XML was accepted");
};

test.each([
  ['<rdf:Description rdf:about="a" rdf:ID="b"/>', "Only one of rdf:about"],
  ['<rdf:Description rdf:nodeID="1x"/>', "Not a valid NCName: 1x"],
  [
    '<rdf:Description rdf:ID="d"/><rdf:Description rdf:ID="d"/>',
    "Found multiple occurrences of rdf:ID='http://example.org/doc#d'.",
  ],
  ["<rdf:li/>", "Illegal node element name: li"],
  [
    '<rdf:Description rdf:about="a"><rdf:Description/></rdf:Description>',
    "Illegal property element name: Description",
  ],
  [
    '<rdf:Description rdf:about="a"><ex:p rdf:resource="b" rdf:nodeID="c"/></rdf:Description>',
    "Found both rdf:resource and rdf:nodeID (c).",
  ],
  [
    '<rdf:Description rdf:about="a"><ex:p rdf:parseType="Literal" ex:q="v"/></rdf:Description>',
    "Found illegal rdf:* properties",
  ],
  [
    '<rdf:Description rdf:about="http://example.org/a b"/>',
    "Invalid IRI according to RDF Turtle",
  ],
  ['<rdf:Description rdf:bagID="b"/>', "rdf:bagID is not supported."],
])("rejects %j", async (body, message) => {
  expect(await rejection(document(body))).toContain(message);
});

test("reports a relative reference without a base as the earlier parser did", async () => {
  const text =
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="foo"/></rdf:RDF>';
  expect(await rejection(text, { baseIRI: "" })).toBe(
    "Found invalid relative IRI 'foo' for a missing baseIRI",
  );
  expect(() => resolveRdfXmlIri("foo", "")).toThrow(/missing baseIRI/u);
  expect(resolveRdfXmlIri("http://x/a/../b", "")).toBe("http://x/b");
});

test("prefixes grammar errors with their position when tracking positions", async () => {
  expect(
    await rejection(document("\n<rdf:li/>"), { trackPosition: true }),
  ).toMatch(/^Line 2 column 1: Illegal node element name: li$/u);
});

test("emits one error and stops after destroy", async () => {
  const parser = new RdfXmlParser({ dataFactory: rdfDataFactory });
  const errors = [];
  const quads = [];
  parser.on("error", (error) => errors.push(error));
  parser.on("data", (quad) => {
    quads.push(quad);
    parser.destroy(new Error("stop"));
  });
  expect(
    parser.write(
      document('<rdf:Description rdf:about="a" ex:p="1" ex:q="2"/>'),
    ),
  ).toBe(true);
  parser.destroy(new Error("again"));
  expect(parser.write("ignored")).toBe(true);
  expect(errors.map(({ message }) => message)).toEqual(["stop"]);
  expect(quads).toHaveLength(1);
  expect(parser.destroyed).toBe(true);
});
