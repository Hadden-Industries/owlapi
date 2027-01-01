import { expect, jest, test } from "@jest/globals";
import { RdfXmlParser as StockRdfXmlParser } from "rdfxml-streaming-parser";
import { datasetsAreIsomorphic } from "../../../util/rdf-dataset-isomorphism.mjs";
import { DataFactory } from "../../rdfjs/dataModel.js";
import { rdfDataFactory, rdfDatasetFactory } from "../../rdfjs/environment.js";
import { XmlChunkTokens } from "../xml/xmlChunkTokens.js";
import { createXmlPreparation } from "../xml/xmlPreparation.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/owlOntologyLoaderConfiguration.js";
import { XmlPosition } from "../xml/xmlDiagnostics.js";
import { RdfXmlParser } from "./rdfXmlParser.js";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const head =
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:ex="http://example.org/" xml:base="http://example.org/doc">';
const document = (body) => `${head}${body}</rdf:RDF>`;

test("the discarded RDF suffix validates grammar without publishing its statements", () => {
  const allocated = [];
  const parser = new RdfXmlParser({
    dataFactory: rdfDataFactory,
    usesJavaBehavior: true,
    onBlankAllocation: (term) => allocated.push(term),
  });
  const quads = [],
    errors = [];
  parser.on("data", (quad) => quads.push(quad));
  parser.on("error", (error) => errors.push(error));
  const config = new OWLOntologyLoaderConfiguration({
    behaviorProfileId: "java-owlapi-5.5.1",
  }).setEntityExpansionLimit("1");
  const read = createXmlPreparation(config);
  const dtd =
    '<!DOCTYPE rdf:RDF [<!ENTITY x " "><!ENTITY load "<ex:Book><ex:p>hidden</ex:p><rdf:Description/>&x;</ex:Book>">]>';
  parser.writeTokens(
    read(
      dtd +
        document(
          "<rdf:Description><ex:p>published</ex:p></rdf:Description>&load;",
        ),
      true,
    ),
  );
  expect(quads.map(({ object }) => object.value)).toEqual(["published"]);
  expect(allocated).toEqual([quads[0].subject]);
  expect(errors[0].message).toContain(
    "Illegal property element name: Description",
  );
});

const parse = (Parser, text, options = {}, quads = []) =>
  new Promise((resolve, reject) => {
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

// Native Java callbacks, projected onto syntax allocations only. A typed
// child can also allocate an OWL individual later in the consumer.
async function collectionTrace(
  children,
  { identified = false, capture = true } = {},
) {
  const quads = [];
  const allocations = new Map();
  const baseIRI = "https://example.test/document";
  const xml =
    `<rdf:RDF xmlns:rdf="${RDF}" xmlns:ex="urn:roles:"><rdf:Description rdf:about="urn:roles:s">` +
    `<ex:items rdf:parseType="Collection"${identified ? ' rdf:ID="link"' : ""}>${children}</ex:items>` +
    "</rdf:Description></rdf:RDF>";
  await parse(
    RdfXmlParser,
    xml,
    {
      baseIRI,
      usesJavaBehavior: true,
      ...(capture && {
        onBlankAllocation(term) {
          allocations.set(term, {
            name: "g" + (allocations.size + 1),
            after: quads.length,
          });
        },
      }),
    },
    quads,
  );
  const name = (term) =>
    allocations.get(term)?.name ??
    term.value
      .replace(RDF, "rdf:")
      .replace("urn:roles:", ":")
      .replace(baseIRI, "");
  return {
    after: [...allocations.values()].map((item) => item.after),
    events: quads.map(({ subject, predicate, object }) =>
      [subject, predicate, object].map(name).join(" "),
    ),
  };
}

test("collection capture creates the anonymous child before its first cell reference", async () => {
  const member =
    '<rdf:Description><ex:p rdf:resource="urn:roles:o"/></rdf:Description>';
  expect(await collectionTrace(member)).toEqual({
    after: [0, 0],
    events: [
      "g2 rdf:first g1",
      "g2 rdf:type rdf:List",
      ":s :items g2",
      "g1 :p :o",
      "g2 rdf:rest rdf:nil",
    ],
  });
  const ordinary = await collectionTrace(member, { capture: false });
  expect(ordinary.events.map((row) => row.split(" ")[1])).toEqual([
    ":items",
    "rdf:first",
    "rdf:type",
    ":p",
    "rdf:rest",
  ]);
});

test("collection capture finishes the typed child start and attributes before the cell", async () => {
  const member =
    '<ex:T ex:key="value"><ex:p rdf:resource="urn:roles:o"/></ex:T>';
  expect(await collectionTrace(member)).toEqual({
    after: [0, 2],
    events: [
      "g1 rdf:type :T",
      "g1 :key value",
      "g2 rdf:first g1",
      "g2 rdf:type rdf:List",
      ":s :items g2",
      "g1 :p :o",
      "g2 rdf:rest rdf:nil",
    ],
  });
});

test.each([
  ['rdf:type="urn:roles:T" ex:key="v"', ["g1 rdf:type :T", "g1 :key v"]],
  ['ex:key="v" rdf:type="urn:roles:T"', ["g1 :key v", "g1 rdf:type :T"]],
  [
    'ex:left="a" rdf:type="urn:roles:T" ex:right="b"',
    ["g1 :left a", "g1 rdf:type :T", "g1 :right b"],
  ],
])(
  "private XML capture visits %s in attribute order before allocating the cell",
  async (attributes, properties) => {
    const member = `<ex:T ${attributes}/>`;
    expect(await collectionTrace(member, { identified: true })).toEqual({
      after: [0, 1 + properties.length],
      events: [
        "g1 rdf:type :T",
        ...properties,
        "g2 rdf:first g1",
        "g2 rdf:type rdf:List",
        ":s :items g2",
        "#link rdf:type rdf:statement",
        "#link rdf:subject :s",
        "#link rdf:predicate :items",
        "#link rdf:object g2",
        "g2 rdf:rest rdf:nil",
      ],
    });
  },
);

test("private node attributes resolve a relative type against the complete XML scope", async () => {
  const text = document(
    '<rdf:Description ex:left="A" rdf:type="T" xml:base="https://example.test/other/" ex:right="B"/>',
  );
  const quads = await parse(RdfXmlParser, text, {
    usesJavaBehavior: true,
    onBlankAllocation: () => {},
  });
  expect(quads.map(({ object }) => [object.termType, object.value])).toEqual([
    ["Literal", "A"],
    ["NamedNode", "https://example.test/other/T"],
    ["Literal", "B"],
  ]);
  const ordinary = await parse(RdfXmlParser, text, { usesJavaBehavior: true });
  expect(ordinary.map(({ object }) => object.value)).toEqual([
    "A",
    "B",
    "https://example.test/other/T",
  ]);
});

test("collection capture links the previous rest after the new cell and reifies only the parent", async () => {
  const children =
    '<rdf:Description rdf:about="urn:roles:a"/><ex:T><ex:p rdf:resource="urn:roles:o"/></ex:T>';
  expect(await collectionTrace(children, { identified: true })).toEqual({
    after: [0, 7, 8],
    events: [
      "g1 rdf:first :a",
      "g1 rdf:type rdf:List",
      ":s :items g1",
      "#link rdf:type rdf:statement",
      "#link rdf:subject :s",
      "#link rdf:predicate :items",
      "#link rdf:object g1",
      "g2 rdf:type :T",
      "g3 rdf:first g2",
      "g3 rdf:type rdf:List",
      "g1 rdf:rest g3",
      "g2 :p :o",
      "g3 rdf:rest rdf:nil",
    ],
  });
  expect(await collectionTrace("", { identified: true })).toEqual({
    after: [],
    events: [
      ":s :items rdf:nil",
      "#link rdf:type rdf:statement",
      "#link rdf:subject :s",
      "#link rdf:predicate :items",
      "#link rdf:object rdf:nil",
    ],
  });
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

test("maps legacy RDF names and reads empty type references as named terms", async () => {
  const quads = await parse(
    RdfXmlParser,
    document(
      '<rdf:Description about="a" type=""><ex:p resource="b" type=""/></rdf:Description>',
    ),
  );
  const facts = quads.map(({ subject, predicate, object, graph }) => [
    subject.value,
    predicate.value,
    object.termType,
    object.value,
    graph.termType,
  ]);
  expect(new Set(facts.map((fact) => fact.join(" ")))).toEqual(
    new Set([
      "http://example.org/a http://example.org/p NamedNode http://example.org/b DefaultGraph",
      `http://example.org/a ${RDF}type NamedNode http://example.org/doc DefaultGraph`,
      `http://example.org/b ${RDF}type NamedNode http://example.org/doc DefaultGraph`,
    ]),
  );
});

test.each([
  'rdf:about="" rdf:nodeID="name"',
  'rdf:nodeID="name" rdf:about=""',
  'about="a" rdf:about="b"',
  'rdf:about="b" about="a"',
  'rdf:resource="a"',
])("rejects illegal or conflicting node attributes %s", async (attributes) => {
  const text = document(`<rdf:Description ${attributes}/>`);
  await expect(parse(RdfXmlParser, text)).rejects.toThrow();
});

test.each([
  '<ex:p rdf:resource="" rdf:parseType="Resource"/>',
  '<ex:p rdf:parseType="Resource" rdf:resource=""/>',
  '<ex:p rdf:resource="b" rdf:datatype="urn:text"/>',
  '<ex:p rdf:datatype="urn:text" rdf:nodeID="node"/>',
  '<ex:p rdf:datatype="urn:text"><rdf:Description/></ex:p>',
  '<ex:p rdf:resource="b"><rdf:Description/></ex:p>',
  '<ex:p rdf:nodeID="node"><rdf:Description/></ex:p>',
  '<ex:p ex:label="L" rdf:nodeID="n"> </ex:p>',
  '<ex:p rdf:nodeID="n" ex:label="L">&#x9;</ex:p>',
  '<ex:p ex:label="L"><![CDATA[ ]]></ex:p>',
  '<ex:p rdf:resource="b"> </ex:p>',
  "<ex:p><rdf:Description/><rdf:Description/></ex:p>",
  "<ex:p>words<rdf:Description/></ex:p>",
  "<ex:p><rdf:Description/>words</ex:p>",
  '<ex:p rdf:about="a">text</ex:p>',
  '<ex:p rdf:parseType="Resource">words</ex:p>',
  '<ex:p rdf:parseType="Collection">\u00A0</ex:p>',
])("rejects incompatible RDF property production %s", async (property) => {
  const text = document(
    `<rdf:Description rdf:about="a">${property}</rdf:Description>`,
  );
  await expect(parse(RdfXmlParser, text)).rejects.toThrow();
});

test.each([
  'rdf:nodeID="book" ex:label="Catalog"',
  'ex:label="Catalog" rdf:nodeID="book"',
])(
  "allows object properties with a node identifier in either attribute order %s",
  async (attributes) => {
    const text = document(
      `<rdf:Description rdf:about="a"><ex:p ${attributes}/></rdf:Description>`,
    );
    const [link, label] = await parse(RdfXmlParser, text);
    expect(link).toMatchObject({
      predicate: { value: "http://example.org/p" },
      object: { termType: "BlankNode" },
    });
    expect(label.subject.equals(link.object)).toBe(true);
    expect(label).toMatchObject({
      predicate: { value: "http://example.org/label" },
      object: { termType: "Literal", value: "Catalog" },
    });
  },
);

test("reifies the outer statement for an identified empty collection", async () => {
  const text = document(
    '<rdf:Description rdf:about="a"><ex:items rdf:ID="record" rdf:parseType="Collection"/></rdf:Description>',
  );
  const quads = await parse(RdfXmlParser, text);
  expect(
    quads.map(({ subject, predicate, object }) => [
      subject.value,
      predicate.value,
      object.value,
    ]),
  ).toEqual([
    ["http://example.org/a", "http://example.org/items", RDF + "nil"],
    ["http://example.org/doc#record", RDF + "type", RDF + "Statement"],
    ["http://example.org/doc#record", RDF + "subject", "http://example.org/a"],
    [
      "http://example.org/doc#record",
      RDF + "predicate",
      "http://example.org/items",
    ],
    ["http://example.org/doc#record", RDF + "object", RDF + "nil"],
  ]);
});

test.each(["", '<rdf:Description rdf:about="urn:item"/>'])(
  "reifies an authored rdf:rest independently of factory interning (%#)",
  async (member) => {
    const dataFactory = new DataFactory();
    const rest = dataFactory.namedNode(RDF + "rest");
    dataFactory.namedNode = (iri) =>
      iri === rest.value ? rest : rdfDataFactory.namedNode(iri);
    const text = document(
      `<rdf:Description rdf:about="urn:book"><rdf:rest rdf:ID="record" rdf:parseType="Collection">${member}</rdf:rest></rdf:Description>`,
    );
    const quads = await parse(RdfXmlParser, text, { dataFactory });
    expect(quads).toHaveLength(member ? 7 : 5);
    expect(values(quads, RDF + "predicate")).toEqual([RDF + "rest"]);
    expect(values(quads, RDF + "subject")).toEqual(["urn:book"]);
    expect(values(quads, RDF + "object")).toEqual([quads[0].object.value]);
    expect(quads[0].object.termType).toBe(member ? "BlankNode" : "NamedNode");
    expect(values(quads, RDF + "rest").at(-1)).toBe(RDF + "nil");
  },
);

test.each(['rdf:resource="urn:b" type="urn:T"', 'type="urn:T" rdf:nodeID="b"'])(
  "only reifies the outer link of an attributed empty property (%#)",
  async (attributes) => {
    const text = document(
      `<rdf:Description rdf:about="urn:a"><ex:p ${attributes} rdf:version="1.2" rdf:annotation="urn:r"/></rdf:Description>`,
    );
    const quads = await parse(RdfXmlParser, text);
    expect(quads).toHaveLength(3);
    const [link, annotation, type] = quads;
    expect(annotation.subject.value).toBe("urn:r");
    expect(annotation.predicate.value).toBe(RDF + "reifies");
    expect(annotation.object.equals(link)).toBe(true);
    expect(type.subject.equals(link.object)).toBe(true);
    expect(type.predicate.value).toBe(RDF + "type");
    expect(type.object).toMatchObject({
      termType: "NamedNode",
      value: "urn:T",
    });
  },
);

test("resolves the RDF 1.2 reifier and uses a default-graph inner triple", async () => {
  const graph = rdfDataFactory.namedNode("urn:catalog:graph");
  const text = document(
    '<rdf:Description rdf:about="a"><ex:p rdf:annotation="note" rdf:version="1.2">Label</ex:p></rdf:Description>',
  );
  const quads = await parse(RdfXmlParser, text, { defaultGraph: graph });
  expect(quads).toHaveLength(2);
  expect(quads[0].graph).toBe(graph);
  expect(quads[1]).toMatchObject({
    subject: { value: "http://example.org/note" },
    predicate: { value: RDF + "reifies" },
    graph,
    object: { termType: "Quad", graph: { termType: "DefaultGraph" } },
  });
});

test.each([
  'rdf:annotationNodeID="bad name" rdf:version="1.2"',
  'rdf:annotation="note" rdf:annotationNodeID="record" rdf:version="1.2"',
])("refuses invalid RDF 1.2 reifier syntax %s", async (attributes) => {
  const text = document(
    `<rdf:Description rdf:about="a"><ex:p ${attributes}>Text</ex:p></rdf:Description>`,
  );
  await expect(parse(RdfXmlParser, text)).rejects.toThrow();
});

test.each([
  'rdf:version="1.2-basic" its:dir="rtl"',
  'its:dir="rtl" rdf:version="1.2-basic"',
])(
  "applies RDF/XML direction before reading attributes regardless of order %s",
  async (controls) => {
    const text = document(
      '<rdf:Description xmlns:its="http://www.w3.org/2005/11/its" rdf:about="a" xml:lang="ar" ' +
        controls +
        ' ex:name="عنوان"><ex:p>دليل</ex:p><ex:q its:dir="">صفة</ex:q></rdf:Description>',
    );
    const quads = await parse(RdfXmlParser, text);
    expect(
      quads.map(({ object }) => [
        object.value,
        object.language,
        object.direction,
      ]),
    ).toEqual([
      ["عنوان", "ar", "rtl"],
      ["دليل", "ar", "rtl"],
      ["صفة", "ar", ""],
    ]);
    await expect(
      parse(
        RdfXmlParser,
        text.replace('rdf:version="1.2-basic"', 'rdf:version="1.1"'),
      ),
    ).rejects.toThrow("its:dir requires RDF/XML version 1.2");
  },
);

test.each(["annotation", "annotationNodeID", "version"])(
  "treats rdf:%s as an ordinary element in a 1.1 scope",
  async (name) => {
    const text = document(
      `<rdf:${name} rdf:about="urn:book" rdf:version="1.1"><rdf:${name}>source</rdf:${name}></rdf:${name}>`,
    );
    const quads = await parse(RdfXmlParser, text);
    expect(values(quads, RDF + "type")).toEqual([RDF + name]);
    expect(values(quads, RDF + name)).toEqual(["source"]);
    await expect(
      parse(
        RdfXmlParser,
        text.replace('rdf:version="1.1"', 'rdf:version="1.2"'),
      ),
    ).rejects.toThrow(/Illegal/u);
  },
);

test("omits reserved XML subtrees outside XML literals and still checks their XML", async () => {
  const reserved =
    '<XMLNote xmlns="urn:catalog:">private<ex:q>hidden</ex:q></XMLNote>';
  const text = document(
    `<rdf:Description rdf:about="a">${reserved}<ex:p>title</ex:p><ex:xml rdf:parseType="Literal"><XMLNote>visible</XMLNote></ex:xml></rdf:Description>`,
  );
  const quads = await parse(RdfXmlParser, text);
  expect(quads.map(({ object }) => object.value)).toEqual([
    "title",
    "<XMLNote>visible</XMLNote>",
  ]);
  await expect(
    parse(RdfXmlParser, text.replace("</ex:q>", "</ex:p>")),
  ).rejects.toThrow(/closing|close|mismatch/iu);
});

test("locates skipped attributes in one forward pass over the start tag", async () => {
  const attributes = Array.from({ length: 32 }, (_, i) => `note${i}="value"`);
  const text = document(
    `<rdf:Description rdf:about="a"\r\n  ${attributes.join("\r\n  ")}/>`,
  );
  const diagnostics = [];
  const advance = jest.spyOn(XmlPosition.prototype, "advance");
  const scanned = () =>
    advance.mock.calls.reduce((sum, [part]) => sum + part.length, 0);
  try {
    await parse(RdfXmlParser, text, { recoverAttributes: true });
    const readerWork = scanned();
    advance.mockClear();
    await parse(RdfXmlParser, text, {
      recoverAttributes: true,
      trackPosition: true,
      onDiagnostic: (event) => diagnostics.push(event),
    });
    expect(diagnostics).toMatchObject(
      attributes.map((name, i) => ({
        offset: text.indexOf(name),
        line: i + 2,
        column: 3,
      })),
    );
    // Location reporting adds at most one diagnostic pass to normal XML work.
    expect(scanned() - readerWork).toBeLessThanOrEqual(text.length);
  } finally {
    advance.mockRestore();
  }
});

test("ignores reserved XML-named attributes and refuses misplaced RDF syntax names", async () => {
  const normalized = document(
    '<rdf:Description rdf:about="a" XMLCatalog="internal"><ex:p>title</ex:p></rdf:Description>',
  );
  const quads = await parse(RdfXmlParser, normalized);
  expect(quads.map(({ object }) => object.value)).toEqual(["title"]);
  for (const payload of [
    '<rdf:datatype rdf:about="a"/>',
    '<rdf:Description rdf:about="a"><rdf:datatype>title</rdf:datatype></rdf:Description>',
    '<rdf:Description rdf:about="a" rdf:Description="title"/>',
    '<rdf:Description rdf:about="a"><ex:p rdf:li="title"/></rdf:Description>',
  ]) {
    await expect(
      parse(RdfXmlParser, document(payload), { recoverAttributes: true }),
    ).rejects.toThrow(/Illegal/u);
  }
});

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
