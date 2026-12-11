import { test, expect } from "@jest/globals";
import { EventEmitter } from "node:events";
import { addAbortSignal, PassThrough, Transform } from "node:stream";
import { runInNewContext } from "node:vm";
import { IRI, OWLDocumentFormats, OWLManager } from "../../../index.js";
import {
  StreamDocumentTarget,
  StreamDocumentSource,
  StringDocumentSource,
  StringDocumentTarget,
} from "../../../io/index.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/owlOntologyLoaderConfiguration.js";
import { RdfXmlParser } from "./rdfXmlParser.js";
import {
  RdfXmlSyntaxAdapter,
  readRdfXmlDocumentBase,
} from "./rdfXmlSyntaxAdapter.js";

const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const owl = "http://www.w3.org/2002/07/owl#";
const documentIRI = "https://retrieval.example.org/pinned.owl";

test("keeps the authored namespace classification and the next generated XML literal aligned", async () => {
  const text = `<r:RDF xmlns:r="${rdf}" xmlns:other="${rdf}\u00a0" xmlns:ex="urn:example:">
    <r:Description r:about="urn:catalog">
      <ex:label other:parseType="Literal"/>
      <ex:markup r:parseType="Literal"><b xmlns="urn:markup">Catalog</b></ex:markup>
    </r:Description>
  </r:RDF>`;
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => import("rdfxml-streaming-parser"),
  });
  for (const source of [
    new StringDocumentSource(text, { documentIRI }),
    streamSource(text, 7),
  ]) {
    const dataset = [...(await adapter.parse(source))];
    expect(
      dataset.find(({ predicate }) => predicate.value === "urn:example:markup")
        ?.object.value,
    ).toBe('<b xmlns="urn:markup">Catalog</b>');
    expect(
      dataset.find(
        ({ predicate }) => predicate.value === rdf + "\u00a0parseType",
      )?.object.value,
    ).toBe("Literal");
  }
});

test.each([
  ["", "example:/catalog/index", "..//books", "example:/.//books"],
  [
    '<?xml version="1.1"?>',
    "https://example.org/cat\u2028alog/types/",
    "entry",
    "https://example.org/cat\u2028alog/types/entry",
  ],
])(
  "resolves the datatype once against the validated property base (%j, %j)",
  async (header, base, lexical, datatype) => {
    const text = `${header}<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:example:"><r:Description r:about="urn:catalog">
    <ex:label xml:base="${base}" r:datatype="${lexical}">Catalog</ex:label>
  </r:Description></r:RDF>`;
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => import("rdfxml-streaming-parser"),
    });
    for (const source of [
      new StringDocumentSource(text, { documentIRI }),
      streamSource(text, 7),
    ]) {
      const [quad] = await adapter.parse(source);
      expect(quad.object.datatype.value).toBe(datatype);
    }
  },
);

test("passes canonical literals to bound comparison subclass callbacks before copies", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  const resolved = [];
  const created = [];
  class CopyingParser extends Stock {
    constructor(options) {
      super(options);
      this.createLiteral = this.createLiteral.bind(this);
      this.valueToUri = this.valueToUri.bind(this);
    }

    valueToUri(value, frame) {
      resolved.push([value, frame.baseIRI]);
      return super.valueToUri(value, frame);
    }

    createLiteral(value, frame) {
      created.push(value);
      return super.createLiteral(value, frame);
    }

    emitTriple(subject, predicate, object, ...tail) {
      const copy =
        object.termType === "Literal"
          ? this.dataFactory.literal(object.value, object.datatype)
          : object;
      return super.emitTriple(subject, predicate, copy, ...tail);
    }
  }
  const text = `<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:example:"><r:Description r:about="urn:catalog">
    <ex:markup r:parseType="Literal"><item xmlns="urn:markup" z="last" a="first"/></ex:markup>
    <ex:label xml:base="https://example.org/types/" r:datatype="entry">Catalog</ex:label>
  </r:Description></r:RDF>`;
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: CopyingParser }),
  });
  const [markup, label] = await adapter.parse(streamSource(text, 7));
  expect(markup.object.value).toBe(
    '<item xmlns="urn:markup" a="first" z="last"></item>',
  );
  expect(created).toContain(markup.object.value);
  expect(label.object.datatype.value).toBe("https://example.org/types/entry");
  expect(resolved).toContainEqual(["entry", "https://example.org/types/"]);
});

test.each([
  'ex:other="value" r:datatype="entry"',
  'r:datatype="entry" r:parseType="Literal"',
])(
  "preserves the authored datatype in the comparison grammar diagnostic (%s)",
  async (attributes) => {
    const text = `<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:example:"><r:Description r:about="urn:catalog">
    <ex:label xml:base="https://example.org/types/" ${attributes}>Catalog</ex:label>
  </r:Description></r:RDF>`;
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => import("rdfxml-streaming-parser"),
    });
    await expect(adapter.parse(streamSource(text, 7))).rejects.toMatchObject({
      parserMessage: expect.stringContaining("rdf:datatype (entry)"),
    });
  },
);

test.each(["<![CDATA[&&&&&&&&&&&&]]>", "A\r\u0085B", "<![CDATA[A\r\u0085B]]>"])(
  "keeps stock XML callback positions after %s",
  async (body) => {
    const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
    const text = `<?xml version="1.1"?><rdf:RDF xmlns:rdf="${rdf}" xmlns:ex="urn:example:"><rdf:Description rdf:about="urn:s"><ex:p>${body}</ex:p><rdf:Description/></rdf:Description></rdf:RDF>`;
    const raw = new Stock({ baseIRI: documentIRI, trackPosition: true });
    const failure = new Promise((resolve) => raw.on("error", resolve));
    raw.end(text);
    const { message } = await failure;
    const [, line, column] = /line\s+(\d+) column\s+(\d+)/iu.exec(message);
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: Stock }),
    });
    for (const input of [
      new StringDocumentSource(text, { documentIRI }),
      streamSource(text, 1),
    ]) {
      await expect(
        adapter.parse(input, { sourceLocations: true }),
      ).rejects.toMatchObject({ line: Number(line), column: Number(column) });
    }
  },
);
test("keeps standalone generated CRs in the provider's source line count", async () => {
  const text = `<!DOCTYPE rdf:RDF [<!ENTITY node '<rdf:Description&#13;rdf:about="urn:s"/>'>]><rdf:RDF xmlns:rdf="${rdf}">&node;<rdf:li/></rdf:RDF>`;
  class Injected extends RdfXmlParser {}
  for (const options of [
    {},
    { loadImplementation: () => import("rdfxml-streaming-parser") },
    { loadImplementation: () => ({ RdfXmlParser: Injected }) },
  ]) {
    const adapter = new RdfXmlSyntaxAdapter(options);
    for (const input of [
      new StringDocumentSource(text, { documentIRI }),
      streamSource(text, 1),
    ])
      await expect(
        adapter.parse(input, { sourceLocations: true }),
      ).rejects.toMatchObject({ line: 2 });
  }
});

test("preserves the stock diagnostic column after a relative datatype", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  const text = `<rdf:RDF xmlns:rdf="${rdf}" xmlns:ex="urn:example:" xml:base="https://example.org/catalog/"><rdf:Description rdf:about="book"><ex:value xml:base="types/" rdf:datatype="kind">Title</ex:value><rdf:Description/></rdf:Description></rdf:RDF>`;
  const raw = new Stock({ baseIRI: documentIRI, trackPosition: true });
  const failure = new Promise((resolve) => raw.on("error", resolve));
  raw.end(text);
  const { message } = await failure;
  const column = Number(/column\s+(\d+)/iu.exec(message)?.[1]);
  expect(column).toBeGreaterThan(1);
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: Stock }),
  });
  await expect(
    adapter.parse(new StringDocumentSource(text, { documentIRI }), {
      sourceLocations: true,
    }),
  ).rejects.toMatchObject({ column });
});

test.each([false, true])(
  "diagnoses a relative xml:base with no inherited base (%s)",
  async (foreign) => {
    const source = new StringDocumentSource(
      `<rdf:RDF xmlns:rdf="${rdf}">\n<rdf:Description xml:base="relative/" rdf:about="item"/>\n</rdf:RDF>`,
    );
    const adapter = new RdfXmlSyntaxAdapter(
      foreign
        ? { loadImplementation: () => import("rdfxml-streaming-parser") }
        : undefined,
    );
    await expect(
      adapter.parse(source, { sourceLocations: true }),
    ).rejects.toMatchObject({
      line: 2,
      parserMessage: expect.stringMatching(/(?:missing|invalid) baseIRI/u),
    });
  },
);

const javaRdfXml = { behaviorProfileId: "java-owlapi-5.5.1" };
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const xsd = "http://www.w3.org/2001/XMLSchema#";
const catalog = "urn:catalog:";
const xmlWithCatalog = (body) =>
  `<rdf:RDF xmlns:rdf="${rdf}" xmlns:rdfs="${rdfs}" xmlns:ex="${catalog}">${body}</rdf:RDF>`;
const catalogBook = (properties, attributes = "") =>
  `<rdf:Description rdf:about="${catalog}Book" ${attributes}>${properties}</rdf:Description>`;
async function* javaRdfXmlGraphs(text) {
  for (const source of [
    new StringDocumentSource(text, { documentIRI }),
    streamSource(text, 7),
  ])
    yield [...(await new RdfXmlSyntaxAdapter().parse(source, javaRdfXml))];
}

test.each(["strict", "compatible", "preserve"])(
  "refuses an unrelated reserved XML document root in %s mode",
  async (parsingMode) => {
    const text = "<XMLCatalog><item/></XMLCatalog>";
    for (const input of [
      new StringDocumentSource(text),
      streamSource(text, 7),
    ]) {
      await expect(
        OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
          input,
          { parsingMode },
        ),
      ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
    }
  },
);

test.each(["Collection", "Resource"])(
  "rejects Java property text when parseType %s overrides a target",
  async (parseType) => {
    const text = xmlWithCatalog(
      catalogBook(
        `<ex:p rdf:parseType="${parseType}" rdf:nodeID="entry">Title</ex:p>`,
      ),
    );
    for (const input of [new StringDocumentSource(text), streamSource(text, 7)])
      await expect(
        new RdfXmlSyntaxAdapter().parse(input, javaRdfXml),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
      });
  },
);

test("keeps typed Java XMLLiteral markup and the text-only lexical form", async () => {
  const attr = `rdf:datatype="${rdf}XMLLiteral"`;
  const text = xmlWithCatalog(
    catalogBook(
      `<ex:p ${attr}>A &amp; B<ex:b/>C</ex:p><ex:q ${attr}>&lt;ex:b/&gt;</ex:q>`,
    ),
  );
  for await (const graph of javaRdfXmlGraphs(text)) {
    expect(
      graph.map(({ object }) => [object.datatype.value, object.value]),
    ).toEqual([
      [rdf + "XMLLiteral", 'A &amp; B<ex:b xmlns:ex="urn:catalog:"></ex:b>C'],
      [rdf + "XMLLiteral", "<ex:b/>"],
    ]);
  }
});

test("keeps all XML events before a typed Java literal selects markup", async () => {
  const attr = `rdf:datatype="${rdf}XMLLiteral"`;
  const body = "e<!--pre-->\u0301<?note here?>X &amp; Y<b/><!--post-->";
  const text = xmlWithCatalog(
    catalogBook(
      `<ex:p ${attr}>${body}</ex:p><ex:q rdf:parseType="Literal">${body}</ex:q><ex:r ${attr}>&lt;a<!--ignored--> &amp; b&gt;<?note tail?></ex:r><ex:s ${attr}/>`,
    ),
  );
  for await (const graph of javaRdfXmlGraphs(text)) {
    const markup = "e<!--pre-->\u0301<?note here?>X &amp; Y<b></b><!--post-->";
    expect(graph.map(({ object }) => object.value)).toEqual([
      markup,
      markup,
      "<a & b>",
      "",
    ]);
  }
});

test.each([`rdf:datatype="${rdf}XMLLiteral"`, 'rdf:parseType="Literal"'])(
  "validates scoped Java literal bases under %s without rewriting their spelling",
  async (attr) => {
    for (const body of [
      '<b xml:base="urn:catalog#old&#xA;view"/>',
      '<b xml:base="chapter/"><c xml:base="urn:catalog#old&#xA;view"/></b>',
    ]) {
      const text = xmlWithCatalog(
        catalogBook(`<ex:p ${attr}>\n${body}</ex:p>`),
      );
      for (const input of [
        new StringDocumentSource(text, { documentIRI }),
        streamSource(text, 5),
      ]) {
        await expect(
          new RdfXmlSyntaxAdapter().parse(input, {
            ...javaRdfXml,
            sourceLocations: true,
          }),
        ).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          line: 2,
          column: body.indexOf(' xml:base="urn:catalog') - 1,
          parserMessage: expect.stringMatching(/xml:base/u),
        });
      }
    }
    const body =
      '<b xml:base="chapter/"><c xml:base="part/"/></b><d xml:base="other/"/>';
    const text = xmlWithCatalog(
      catalogBook(`<ex:p ${attr}>${body}</ex:p><ex:q rdf:resource="book"/>`),
    );
    for await (const graph of javaRdfXmlGraphs(text)) {
      expect(graph[0].object.value).toBe(
        '<b xml:base="chapter/"><c xml:base="part/"></c></b><d xml:base="other/"></d>',
      );
      expect(graph[1].object.value).toBe("https://retrieval.example.org/book");
    }
  },
);

test("a Java literal child inherits its scoped base but its sibling does not", async () => {
  const attr = `rdf:datatype="${rdf}XMLLiteral"`;
  const outer =
    '<b xml:base="https://library.example/chapter/"><c xml:base="part/"/></b>';
  const text = xmlWithCatalog(
    catalogBook(`<ex:p ${attr}>${outer}\n<d xml:base="other/"/></ex:p>`),
  );
  for (const input of [
    new StringDocumentSource(text),
    streamSource(text, 3, {}),
  ]) {
    await expect(
      new RdfXmlSyntaxAdapter().parse(input, {
        ...javaRdfXml,
        sourceLocations: true,
      }),
    ).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      line: 2,
      column: 1,
      parserMessage: expect.stringMatching(/(?:missing|invalid) baseIRI/u),
    });
  }
});

test("the Java manager rejects an invalid scoped base inside an explicit XMLLiteral", async () => {
  const text = xmlWithCatalog(
    catalogBook(
      `<ex:p rdf:datatype="${rdf}XMLLiteral"><b>\n<c xml:base="urn:catalog#old&#xA;view"/></b></ex:p>`,
    ),
  );
  for (const input of [
    new StringDocumentSource(text, { documentIRI, format: "rdfxml" }),
    streamSource(text, 5),
  ]) {
    await expect(
      OWLManager.createOWLOntologyManager(
        javaRdfXml,
      ).loadOntologyFromOntologyDocument(input, { sourceLocations: true }),
    ).rejects.toMatchObject({
      code: "UNPARSABLE_ONTOLOGY",
      errors: expect.arrayContaining([
        expect.objectContaining({
          code: "OWL_SYNTAX_ERROR",
          line: 2,
          column: 1,
          parserMessage: expect.stringMatching(/xml:base/u),
        }),
      ]),
    });
  }
});

test("normative explicit datatypes keep their text-only production", async () => {
  const text = xmlWithCatalog(
    catalogBook(`<ex:p rdf:datatype="${rdf}XMLLiteral"><b/></ex:p>`),
  );
  await expect(
    new RdfXmlSyntaxAdapter().parse(new StringDocumentSource(text)),
  ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
  const markup = xmlWithCatalog(
    catalogBook(
      '<ex:p rdf:parseType="Literal"><b xml:base="chapter/"/></ex:p>',
    ),
  );
  const [quad] = await new RdfXmlSyntaxAdapter().parse(
    new StringDocumentSource(markup),
  );
  expect(quad.object.value).toBe('<b xml:base="chapter/"></b>');
});

test.each([
  ["rdfxml", "rdf:RDF", `xmlns:rdf="${rdf}"`],
  ["owlxml", "Ontology", `xmlns="${owl}"`],
])(
  "automatic %s detection defers a root entity fault to the full input position",
  async (hint, root, namespace) => {
    const doctype = `<!DOCTYPE ${root} []>`;
    const text = `\n\n${doctype}\n<${root} ${namespace} xml:base="urn:x&"/>`;
    for (const format of [undefined, hint]) {
      for (const input of [
        new StringDocumentSource(text),
        streamSource(text, 5, {}),
      ]) {
        expect(input.getFormat()).toBeUndefined();
        await expect(
          OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
            input,
            { format },
          ),
        ).rejects.toMatchObject({
          code: "XML_PARSE_ERROR",
          line: 4,
          column: text.split("\n").at(-1).indexOf("&") + 1,
          offset: text.indexOf("&") - doctype.length,
        });
      }
    }
  },
);

test("Java RDF/XML keeps ordinary unqualified node attributes and ignores qualified resource", async () => {
  const text = xmlWithCatalog(
    catalogBook(
      '<rdfs:label lclang="en" xml:lang="fr">Livre</rdfs:label>',
      'about="edition" owner="Library" rdf:resource="urn:catalog:Other"',
    ),
  );
  for await (const graph of javaRdfXmlGraphs(text)) {
    expect(graph).toHaveLength(3);
    for (const [predicate, value, language] of [
      ["about", "edition", ""],
      ["owner", "Library", ""],
      [rdfs + "label", "Livre", "fr"],
    ]) {
      expect(
        graph.find((quad) => quad.predicate.value === predicate),
      ).toMatchObject({
        subject: { termType: "NamedNode", value: catalog + "Book" },
        object: { termType: "Literal", value, language },
      });
    }
  }
  const manager = OWLManager.createOWLOntologyManager(javaRdfXml);
  const ontology = await manager.loadOntologyFromOntologyDocument(
    new StringDocumentSource(text, { documentIRI, format: "rdfxml" }),
  );
  expect(
    [...ontology.getAxioms()].map(({ property }) => property.iri.value).sort(),
  ).toEqual(["about", rdfs + "label", "owner"].sort());
});

test.each([
  [
    'rdf:resource="urn:catalog:Editor"',
    'rdf:datatype="http://www.w3.org/2001/XMLSchema#string"',
  ],
  [
    'rdf:datatype="http://www.w3.org/2001/XMLSchema#string"',
    'rdf:resource="urn:catalog:Editor"',
  ],
  [
    'rdf:nodeID="Editor"',
    'rdf:datatype="http://www.w3.org/2001/XMLSchema#string"',
  ],
  [
    'rdf:datatype="http://www.w3.org/2001/XMLSchema#string"',
    'rdf:nodeID="Editor"',
  ],
])(
  "Java RDF/XML preserves the target with datatype and property attributes (%#)",
  async (first, second) => {
    const text = xmlWithCatalog(
      catalogBook(
        `<ex:editor ${first} ${second} rdf:about="urn:catalog:Ignore"
       rdf:type="urn:catalog:Role" parseType="Resource" xml:lang="fr"/>`,
      ),
    );
    for await (const graph of javaRdfXmlGraphs(text)) {
      expect(graph).toHaveLength(4);
      const edge = graph.find(
        ({ predicate }) => predicate.value === catalog + "editor",
      );
      const target = edge.object;
      expect(target.termType).toBe(
        [first, second].some((attr) => attr.startsWith("rdf:nodeID"))
          ? "BlankNode"
          : "NamedNode",
      );
      for (const [predicate, kind, value] of [
        [rdf + "type", "NamedNode", catalog + "Role"],
        [rdf + "datatype", "Literal", xsd + "string"],
        ["parseType", "Literal", "Resource"],
      ]) {
        const property = graph.find(
          (quad) => quad.predicate.value === predicate,
        );
        expect(property.subject.equals(target)).toBe(true);
        expect(property.object).toMatchObject({ termType: kind, value });
        if (kind === "Literal") expect(property.object.language).toBe("fr");
      }
    }
  },
);

test("Java RDF/XML ignores non-controls on literal properties even if named like RDF syntax", async () => {
  const text = xmlWithCatalog(
    catalogBook(
      '<ex:x resource="urn:catalog:Editor" parseType="Literal" rdf:about="urn:catalog:Other">Title</ex:x>' +
        '<ex:empty rdf:type="urn:catalog:Role" ex:name="ignored"/>',
    ),
  );
  for await (const graph of javaRdfXmlGraphs(text)) {
    expect(graph).toHaveLength(2);
    for (const [predicate, value] of [
      ["x", "Title"],
      ["empty", ""],
    ]) {
      expect(
        graph.find((quad) => quad.predicate.value === catalog + predicate),
      ).toMatchObject({
        object: {
          termType: "Literal",
          value,
          datatype: { value: xsd + "string" },
        },
      });
    }
  }
});

test.each([
  [`rdf:resource="urn:catalog:Other" rdf:datatype="${rdf}XMLLiteral"`, ""],
  [`rdf:datatype="${rdf}XMLLiteral" rdf:nodeID="editor"`, "<b>Title</b>"],
  [
    `rdf:parseType="Resource" rdf:datatype="${rdf}XMLLiteral" rdf:resource=""`,
    "Title",
  ],
  ['rdf:resource="" rdf:parseType="other"', "Title"],
])(
  "Java RDF/XML selects the XML literal production before a target (%#)",
  async (attributes, value) => {
    const text = xmlWithCatalog(
      catalogBook(`<ex:x ${attributes}>${value}</ex:x>`),
    );
    for await (const graph of javaRdfXmlGraphs(text)) {
      expect(graph).toMatchObject([
        {
          subject: { value: catalog + "Book" },
          predicate: { value: catalog + "x" },
          object: {
            termType: "Literal",
            datatype: { value: rdf + "XMLLiteral" },
            value,
          },
        },
      ]);
    }
  },
);

test.each([
  ['rdf:resource="" rdf:parseType="Resource"', { termType: "BlankNode" }],
  [
    'rdf:parseType="Collection" rdf:nodeID="editor"',
    { termType: "NamedNode", value: rdf + "nil" },
  ],
])(
  "Java RDF/XML selects a parseType production before a target (%#)",
  async (attributes, object) => {
    const text = xmlWithCatalog(catalogBook(`<ex:x ${attributes}/>`));
    for await (const graph of javaRdfXmlGraphs(text)) {
      expect(graph).toMatchObject([
        {
          subject: { value: catalog + "Book" },
          predicate: { value: catalog + "x" },
          object,
        },
      ]);
    }
  },
);

test.each([
  '<ex:x ex:label="L" rdf:datatype="urn:T"><rdf:Description/></ex:x>',
  "<ex:x>Title<rdf:Description/></ex:x>",
  "<ex:x><rdf:Description/>Title</ex:x>",
  '<ex:x rdf:resource="urn:catalog:Editor"> </ex:x>',
])(
  "Java RDF/XML rejects content outside the selected production (%#)",
  async (property) => {
    const text = xmlWithCatalog(catalogBook(property));
    for (const source of [
      new StringDocumentSource(text, { documentIRI }),
      streamSource(text, 7),
    ]) {
      await expect(
        new RdfXmlSyntaxAdapter().parse(source, javaRdfXml),
      ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
    }
  },
);

test("Java RDF/XML keeps both child labels and only the last resource link", async () => {
  const text = xmlWithCatalog(
    catalogBook(`
    <ex:editor ex:name="ignored">
      <rdf:Description rdf:about="urn:catalog:First"><rdfs:label>First</rdfs:label></rdf:Description>
      <rdf:Description rdf:about="urn:catalog:Last"><rdfs:label>Last</rdfs:label></rdf:Description>
    </ex:editor>`),
  );
  for await (const graph of javaRdfXmlGraphs(text)) {
    expect(graph).toHaveLength(3);
    expect(
      graph.filter(({ predicate }) => predicate.value === catalog + "editor"),
    ).toMatchObject([
      {
        subject: { value: catalog + "Book" },
        object: { termType: "NamedNode", value: catalog + "Last" },
      },
    ]);
    expect(
      graph
        .filter(({ predicate }) => predicate.value === rdfs + "label")
        .map(({ object }) => object.value)
        .sort(),
    ).toEqual(["First", "Last"]);
  }
});

test.each(["Title", '<rdf:Description rdf:about="urn:catalog:Other"/>'])(
  "Java RDF/XML rejects content after an explicit resource attribute (%#)",
  async (content) => {
    const text = xmlWithCatalog(
      catalogBook(`<ex:x rdf:resource="urn:catalog:Editor">${content}</ex:x>`),
    );
    for (const source of [
      new StringDocumentSource(text, { documentIRI }),
      streamSource(text, 7),
    ]) {
      await expect(
        new RdfXmlSyntaxAdapter().parse(source, javaRdfXml),
      ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
    }
  },
);

test.each([
  ['rdf:parseType="Collection"', "", "NamedNode", rdf + "nil"],
  ['rdf:resource="urn:catalog:Editor"', "", "NamedNode", catalog + "Editor"],
  [
    'rdf:datatype="http://www.w3.org/2001/XMLSchema#integer"',
    "3",
    "Literal",
    "3",
  ],
])(
  "Java RDF/XML reifies the outer statement with lowercase rdf:statement (%#)",
  async (attributes, value, type, objectValue) => {
    const text = xmlWithCatalog(
      catalogBook(`<ex:x rdf:ID="link" ${attributes}>${value}</ex:x>`),
    );
    for await (const graph of javaRdfXmlGraphs(text)) {
      expect(graph).toHaveLength(5);
      const edge = graph.find(
        ({ predicate }) => predicate.value === catalog + "x",
      );
      expect(edge.object).toMatchObject({ termType: type, value: objectValue });
      const reified = graph.filter(
        ({ subject }) => subject.value === documentIRI + "#link",
      );
      expect(
        reified
          .map(({ predicate, object }) => [predicate.value, object.value])
          .sort(),
      ).toEqual(
        [
          [rdf + "object", objectValue],
          [rdf + "predicate", catalog + "x"],
          [rdf + "subject", catalog + "Book"],
          [rdf + "type", rdf + "statement"],
        ].sort(),
      );
      expect(
        reified
          .find(({ predicate }) => predicate.value === rdf + "object")
          .object.equals(edge.object),
      ).toBe(true);
    }
  },
);

test("Java RDF/XML types each nonempty collection cell without changing its links", async () => {
  const text = xmlWithCatalog(
    catalogBook(`<ex:x rdf:parseType="Collection">
    <rdf:Description rdf:about="urn:catalog:First"/><rdf:Description rdf:about="urn:catalog:Last"/>
  </ex:x>`),
  );
  for await (const graph of javaRdfXmlGraphs(text)) {
    expect(graph).toHaveLength(7);
    let node = graph.find(
      ({ predicate }) => predicate.value === catalog + "x",
    ).object;
    for (const member of ["First", "Last"]) {
      expect(node.termType).toBe("BlankNode");
      const outgoing = graph.filter(({ subject }) => subject.equals(node));
      expect(
        outgoing.find(({ predicate }) => predicate.value === rdf + "type")
          .object.value,
      ).toBe(rdf + "List");
      expect(
        outgoing.find(({ predicate }) => predicate.value === rdf + "first")
          .object.value,
      ).toBe(catalog + member);
      node = outgoing.find(
        ({ predicate }) => predicate.value === rdf + "rest",
      ).object;
    }
    expect(node).toMatchObject({ termType: "NamedNode", value: rdf + "nil" });
  }
});

function streamSource(
  text,
  chunkBytes = 1,
  metadata = { documentIRI, format: "rdfxml" },
) {
  const bytes = new TextEncoder().encode(text);
  return new StreamDocumentSource(async function* () {
    for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
      yield bytes.subarray(offset, offset + chunkBytes);
    }
  }, metadata);
}

test("streams RDF/XML across UTF-8 and markup boundaries with the authored base and XML literal", async () => {
  const text = `<?xml version="1.0"?>
<!DOCTYPE rdf:RDF [<!ENTITY title "café 🐈">]>
<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}" xmlns:ex="urn:example:" xml:base="https://example.org/base/">
  <owl:Ontology rdf:about=""/>
  <owl:AnnotationProperty rdf:about="urn:example:display"/>
  <owl:Class rdf:about="Place">
    <ex:display rdf:parseType="other"><ex:label>&title;</ex:label></ex:display>
  </owl:Class>
</rdf:RDF>`;
  const expected =
    await OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
      new StringDocumentSource(text, {
        documentIRI,
        format: "rdfxml",
      }),
    );
  const source = streamSource(text);
  const result =
    await OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
      source,
    );
  expect(result.getOntologyID().ontologyIRI.value).toBe(
    "https://example.org/base/",
  );
  expect([...result.getAxioms()]).toEqual([...expected.getAxioms()]);
});

test("refuses a malformed streamed document before publishing its ontology", async () => {
  const source = streamSource(
    `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}"><owl:Ontology rdf:about="urn:incomplete"/>`,
    7,
  );
  const manager = OWLManager.createOWLOntologyManager();
  await expect(
    manager.loadOntologyFromOntologyDocument(source),
  ).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
  const id = manager
    .getOWLDataFactory()
    .getOWLOntologyID(IRI.create("urn:incomplete"));
  expect(manager.getOntology(id)).toBeUndefined();
});

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "%s reports a positioned RDF/XML syntax error for an invalid semantic base",
  async (behaviorProfileId) => {
    for (const reference of ["&#xA;", "&#xD;"]) {
      const text = `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}">
  <owl:Ontology xml:base="urn:catalog#old${reference}view" rdf:about="urn:catalog"/>
</rdf:RDF>`;
      for (const source of [
        new StringDocumentSource(text, { documentIRI, format: "rdfxml" }),
        streamSource(text),
      ]) {
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId,
        });
        const expected = {
          code: "OWL_SYNTAX_ERROR",
          line: 2,
          column: 3,
          parserMessage: expect.stringMatching(/(?:xml:base|base IRI)/iu),
        };
        await expect(
          manager.loadOntologyFromOntologyDocument(source, {
            sourceLocations: true,
          }),
        ).rejects.toMatchObject(
          behaviorProfileId === "java-owlapi-5.5.1"
            ? {
                code: "UNPARSABLE_ONTOLOGY",
                errors: expect.arrayContaining([
                  expect.objectContaining(expected),
                ]),
              }
            : expected,
        );
        const id = manager
          .getOWLDataFactory()
          .getOWLOntologyID(IRI.create("urn:catalog"));
        expect(manager.getOntology(id)).toBeUndefined();
      }
    }
  },
);

test.each([false, true])(
  "keeps RDF/XML property-local datatype classification with comparison provider %s",
  async (foreign) => {
    const text = `<rdf:RDF xmlns:rdf="${rdf}" xmlns:ex="urn:example:" xml:base="https://example.org/catalog/">
  <rdf:Description rdf:about="book">
    <ex:explicit xml:base="${rdf.slice(0, -1)}" rdf:datatype="#XMLLiteral">&lt;b /&gt;</ex:explicit>
    <ex:markup rdf:parseType="Literal"><b xmlns="urn:example:markup">Title</b></ex:markup>
    <ex:other xml:base="archive/../types/" rdf:datatype="./nested/../kind#Local">Catalog</ex:other>
  </rdf:Description>
</rdf:RDF>`;
    const adapter = new RdfXmlSyntaxAdapter(
      foreign
        ? { loadImplementation: () => import("rdfxml-streaming-parser") }
        : undefined,
    );
    for (const source of [
      new StringDocumentSource(text, { documentIRI }),
      streamSource(text, 7),
    ]) {
      const dataset = await adapter.parse(source);
      expect(
        [...dataset].map(({ subject, predicate, object }) => [
          subject.value,
          predicate.value,
          object.value,
          object.datatype?.value,
        ]),
      ).toEqual([
        [
          "https://example.org/catalog/book",
          "urn:example:explicit",
          "<b />",
          `${rdf}XMLLiteral`,
        ],
        [
          "https://example.org/catalog/book",
          "urn:example:markup",
          '<b xmlns="urn:example:markup">Title</b>',
          `${rdf}XMLLiteral`,
        ],
        [
          "https://example.org/catalog/book",
          "urn:example:other",
          "Catalog",
          "https://example.org/catalog/types/kind#Local",
        ],
      ]);
    }
  },
);

test("reports invalid authored RDF/XML base through the comparison provider", async () => {
  const text = `<rdf:RDF xmlns:rdf="${rdf}">
  <rdf:Description xml:base="https://example.org/catalog edition/" rdf:about="urn:book"/>
</rdf:RDF>`;
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => import("rdfxml-streaming-parser"),
  });
  for (const source of [
    new StringDocumentSource(text, { documentIRI }),
    streamSource(text, 7),
  ]) {
    await expect(
      adapter.parse(source, { sourceLocations: true }),
    ).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      parserMessage: expect.stringMatching(/(?:xml:base|base IRI)/iu),
      line: 2,
      column: 3,
    });
  }
});

test("keeps RDF/XML root base spelling in semantic terms and source metadata", async () => {
  const text = `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}" xml:base="https://Example.org/café/">
  <owl:Ontology rdf:about=""/>
  <owl:Ontology rdf:about="${documentIRI}"/>
</rdf:RDF>`;
  for (const source of [
    new StringDocumentSource(text, { documentIRI, format: "rdfxml" }),
    streamSource(text),
  ]) {
    const config = new OWLOntologyLoaderConfiguration();
    const dataset = await new RdfXmlSyntaxAdapter().parse(source, config);
    expect(readRdfXmlDocumentBase(dataset)).toBe("https://Example.org/café/");
    expect([...dataset].map(({ subject }) => subject.value)).toContain(
      "https://Example.org/café/",
    );
    const ontology =
      await OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        source,
        { parsingMode: "compatible" },
      );
    expect(ontology.getOntologyID().ontologyIRI.value).toBe(
      "https://Example.org/café/",
    );
  }
});

test("applies byte and entity policies across chunks from a replayable source", async () => {
  const text = `<rdf:RDF xmlns:rdf="${rdf}"/>`;
  const byteLength = new TextEncoder().encode(text).length;
  const source = streamSource(text, 5);
  const manager = OWLManager.createOWLOntologyManager();
  await expect(
    manager.loadOntologyFromOntologyDocument(source, {
      maxInputBytes: byteLength - 1,
    }),
  ).rejects.toMatchObject({
    code: "RESOURCE_LIMIT_EXCEEDED",
    resource: "maxInputBytes",
    observed: byteLength,
  });
  await expect(
    manager.loadOntologyFromOntologyDocument(source),
  ).resolves.toBeDefined();
  const external = streamSource(
    `<!DOCTYPE rdf:RDF SYSTEM "urn:example:external"><rdf:RDF xmlns:rdf="${rdf}"/>`,
    3,
  );
  await expect(
    manager.loadOntologyFromOntologyDocument(external),
  ).rejects.toMatchObject({ code: "SECURITY_POLICY_VIOLATION" });
});

test.each([false, true])(
  "enforces the exact expanded UTF-8 byte limit with entities enabled in the input: %s",
  async (withEntity) => {
    const literal = "éΩ猫🐈";
    const document = (value) =>
      `<rdf:RDF xmlns:rdf="${rdf}" xmlns:ex="urn:example:"><rdf:Description rdf:about="urn:s"><ex:p>${value}</ex:p></rdf:Description></rdf:RDF>`;
    const dtd = `<!DOCTYPE rdf:RDF [\r\n<!ENTITY title "${literal}">\r\n]>`;
    const text = withEntity ? dtd + document("&title;") : document(literal);
    // The DTD markup is removed, with its source line breaks retained.
    const prepared = (withEntity ? "\r\n\r\n" : "") + document(literal);
    const observed = new TextEncoder().encode(prepared).byteLength;
    const adapter = new RdfXmlSyntaxAdapter();
    const config = (maxExpandedXmlBytes) =>
      new OWLOntologyLoaderConfiguration({ maxExpandedXmlBytes });
    const source = streamSource(text);
    const graph = await adapter.parse(source, config(observed));
    expect([...graph][0].object.value).toBe(literal);
    await expect(
      adapter.parse(source, config(observed - 1)),
    ).rejects.toMatchObject({
      resource: "maxExpandedXmlBytes",
      limit: observed - 1,
      observed,
    });
  },
);

test("includes the prolog and retained DTD line breaks in the attribute byte limit", async () => {
  const prolog = "<!--café-->\r\n";
  const value = "content for the author";
  const doctype =
    '<!DOCTYPE r [\r\n<!ENTITY title "' +
    value +
    '"><!ATTLIST r a CDATA #IMPLIED>]>';
  const attributeStart = '<r a="';
  const text = prolog + doctype + attributeStart + '&title;&unknown;"/>';
  const observed = new TextEncoder().encode(
    prolog + "\r\n" + attributeStart + value,
  ).length;
  const adapter = new RdfXmlSyntaxAdapter();
  for (const source of [
    new StringDocumentSource(text),
    streamSource(text, 7),
  ]) {
    await expect(
      adapter.parse(source, {
        behaviorProfileId: "java-owlapi-5.5.1",
        maxExpandedXmlBytes: observed - 1,
      }),
    ).rejects.toMatchObject({
      resource: "maxExpandedXmlBytes",
      limit: observed - 1,
      observed,
    });
  }
});

test.each(["&unfinished ", "&unknown;"])(
  "validates text before the later DTD reference %s",
  async (laterReference) => {
    const doctype = "<!DOCTYPE r:RDF [<!ATTLIST r:RDF marker CDATA #IMPLIED>]>";
    const root = `<r:RDF xmlns:r="${rdf}">`;
    const adapter = new RdfXmlSyntaxAdapter();
    const configuration = { behaviorProfileId: "java-owlapi-5.5.1" };
    const text = doctype + root + "&#0; " + laterReference + "</r:RDF>";
    for (const chunkBytes of [1, text.length]) {
      await expect(
        adapter.parse(streamSource(text, chunkBytes), configuration),
      ).rejects.toMatchObject({
        code: "XML_PARSE_ERROR",
        parserMessage: "Invalid character reference: &#0;",
        offset: root.length,
      });
    }
  },
);

test("charges text bytes before a later malformed reference in the same chunk", async () => {
  const doctype = "<!DOCTYPE r:RDF [<!ATTLIST r:RDF marker CDATA #IMPLIED>]>";
  const root = `<r:RDF xmlns:r="${rdf}">`;
  const text = doctype + root + "        &unfinished </r:RDF>";
  const adapter = new RdfXmlSyntaxAdapter();
  for (const chunkBytes of [1, text.length]) {
    await expect(
      adapter.parse(streamSource(text, chunkBytes), {
        behaviorProfileId: "java-owlapi-5.5.1",
        maxExpandedXmlBytes: root.length + 3,
      }),
    ).rejects.toMatchObject({ resource: "maxExpandedXmlBytes" });
  }
});

test("counts held-back multibyte comments and gives the input limit precedence", async () => {
  const encoder = new TextEncoder();
  const heldBack = encoder.encode("<!--éΩ猫🐈");
  const closing = encoder.encode(`--><rdf:RDF xmlns:rdf="${rdf}"/>`);
  const source = new StreamDocumentSource(() => [
    heldBack.subarray(0, heldBack.length - 1),
    heldBack.subarray(heldBack.length - 1),
    closing,
  ]);
  const adapter = new RdfXmlSyntaxAdapter();
  const limit = heldBack.length - 1;
  for (const [resource, config] of [
    ["maxExpandedXmlBytes", { maxExpandedXmlBytes: limit }],
    ["maxInputBytes", { maxInputBytes: limit, maxExpandedXmlBytes: limit }],
  ]) {
    await expect(adapter.parse(source, config)).rejects.toMatchObject({
      resource,
      limit,
      observed: heldBack.length,
    });
  }
});

test("keeps literal namespaces, authored base, and inherited language on a wrapped root", async () => {
  const text = `<rdf:Description xmlns:rdf="${rdf}" xmlns:ex="urn:example:" xml:base="https://example.test/base/" xml:lang="en" rdf:about="subject">
    <ex:label>café</ex:label>
    <ex:markup r:parseType="other" xmlns:r="${rdf}" xmlns:padding="urn:padding:${"x".repeat(1000)}"><n:outer xmlns:n="urn:outer:"><n:item xmlns:n="urn:inner:"/><n:item>猫🐈</n:item></n:outer></ex:markup>
    <ex:typed rdf:datatype="${rdf}XMLLiteral">&lt;br /&gt;</ex:typed>
  </rdf:Description>`;
  const adapter = new RdfXmlSyntaxAdapter();
  const configuration = { behaviorProfileId: "java-owlapi-5.5.1" };
  const expected = [
    ["urn:example:label", "café", "en", rdf + "langString"],
    [
      "urn:example:markup",
      '<n:outer xmlns:n="urn:outer:"><n:item xmlns:n="urn:inner:"></n:item><n:item>猫🐈</n:item></n:outer>',
      "",
      rdf + "XMLLiteral",
    ],
    ["urn:example:typed", "<br />", "", rdf + "XMLLiteral"],
  ];
  for (const source of [
    streamSource(text, 23),
    new StringDocumentSource(text, { documentIRI }),
  ]) {
    const graph = await adapter.parse(source, configuration);
    const actual = [...graph];
    expect(actual.map(({ subject }) => subject.value)).toEqual(
      Array(3).fill("https://example.test/base/subject"),
    );
    expect(
      actual.map(({ predicate, object }) => [
        predicate.value,
        object.value,
        object.language,
        object.datatype.value,
      ]),
    ).toEqual(expected);
  }
});

test.each([true, false])(
  "counts authored bytes when normalizing parseType, wrapped root %s",
  async (wrapped) => {
    const namespaces = `xmlns:rdf="${rdf}" xmlns:ex="urn:example:"`;
    const property = '<ex:p rdf:parseType="other"><em>🐈</em></ex:p>';
    const text = wrapped
      ? `<!--é--><rdf:Description ${namespaces} rdf:about="urn:s">${property}</rdf:Description>`
      : `<!--é--><rdf:RDF ${namespaces}><rdf:Description rdf:about="urn:s">${property}</rdf:Description></rdf:RDF>`;
    const authoredBytes = new TextEncoder().encode(text).byteLength;
    const source = streamSource(text, authoredBytes);
    const adapter = new RdfXmlSyntaxAdapter();
    const configuration = { behaviorProfileId: "java-owlapi-5.5.1" };
    const graph = await adapter.parse(source, {
      ...configuration,
      maxExpandedXmlBytes: authoredBytes,
    });
    expect(graph.size).toBe(1);
    await expect(
      adapter.parse(source, {
        ...configuration,
        maxExpandedXmlBytes: authoredBytes - 1,
      }),
    ).rejects.toMatchObject({
      resource: "maxExpandedXmlBytes",
      limit: authoredBytes - 1,
      observed: authoredBytes,
    });
  },
);

test("counts expanded entity markup once when it yields several provider tokens", async () => {
  const tag = "<ex:p>é</ex:p>";
  const body = (value) =>
    `<rdf:RDF xmlns:rdf="${rdf}" xmlns:ex="urn:example:"><rdf:Description rdf:about="urn:s">${value}</rdf:Description></rdf:RDF>`;
  const text = `<!DOCTYPE rdf:RDF [<!ENTITY property "${tag}">]>\n${body("&property;")}`;
  const authoredBytes = new TextEncoder().encode("\n" + body(tag)).byteLength;
  const adapter = new RdfXmlSyntaxAdapter();
  const source = streamSource(text, new TextEncoder().encode(text).byteLength);
  const graph = await adapter.parse(source, {
    maxExpandedXmlBytes: authoredBytes,
  });
  expect([...graph][0].object.value).toBe("é");
  await expect(
    adapter.parse(source, { maxExpandedXmlBytes: authoredBytes - 1 }),
  ).rejects.toMatchObject({
    resource: "maxExpandedXmlBytes",
    limit: authoredBytes - 1,
    observed: authoredBytes,
  });
});

test("enforces the raw attribute limit while framing an over-limit start tag", async () => {
  const namespaces = Array.from(
    { length: 200 },
    (_, index) => ` xmlns:n${index}="urn:namespace:${index}"`,
  ).join("");
  const text = `<rdf:RDF xmlns:rdf="${rdf}"${namespaces}><rdf:Description rdf:about="urn:s"><n0:value rdf:parseType="Resource"/></rdf:Description></rdf:RDF>`;
  await expect(
    new RdfXmlSyntaxAdapter().parse(streamSource(text, text.length), {
      behaviorProfileId: "java-owlapi-5.5.1",
      maxExpandedXmlBytes: 1,
    }),
  ).rejects.toMatchObject({
    resource: "maxAttributesPerElement",
    limit: 200,
    observed: 201,
  });
});

test("enforces Java's attribute limit on literal-free RDF/XML", async () => {
  const attributes = Array.from(
    { length: 205 },
    (_, index) => ` a${index}="café"`,
  ).join("");
  const text = `<rdf:RDF xmlns:rdf="${rdf}"><rdf:Description${attributes}/></rdf:RDF>`;
  for (const source of [
    new StringDocumentSource(text),
    streamSource(text, 29),
  ]) {
    await expect(
      new RdfXmlSyntaxAdapter().parse(source, {
        behaviorProfileId: "java-owlapi-5.5.1",
      }),
    ).rejects.toMatchObject({
      resource: "maxAttributesPerElement",
      limit: 200,
      observed: 201,
    });
  }
});

test.each(["& ", "&name<"])(
  "reports a malformed reference %j before requesting another chunk",
  async (tail) => {
    const first = new TextEncoder().encode(
      `<rdf:RDF xmlns:rdf="${rdf}">${tail}`,
    );
    const source = new StreamDocumentSource(function* () {
      yield first;
      throw new Error("read after the malformed reference");
    });
    await expect(new RdfXmlSyntaxAdapter().parse(source)).rejects.toMatchObject(
      {
        code: "XML_PARSE_ERROR",
        parserMessage: "Malformed reference",
      },
    );
  },
);

test("reports the earlier RDF/XML fault when invalid UTF-8 arrives in the same or a later chunk", async () => {
  const first = new TextEncoder().encode(`<rdf:RDF xmlns:rdf="${rdf}">& `);
  const invalid = Uint8Array.of(0xff);
  const combined = Uint8Array.from([...first, ...invalid]);
  for (const chunks of [[combined], [first, invalid]]) {
    const source = new StreamDocumentSource(() => chunks);
    await expect(new RdfXmlSyntaxAdapter().parse(source)).rejects.toMatchObject(
      {
        code: "XML_PARSE_ERROR",
        parserMessage: "Malformed reference",
      },
    );
  }
});

test("reports the earlier malformed reference before preparing a complete start tag", async () => {
  const start = `<!DOCTYPE rdf:RDF []><rdf:RDF xmlns:rdf="${rdf}">&name<`;
  const rest = 'rdf:Description rdf:about="&missing;"/></rdf:RDF>';
  const encoder = new TextEncoder();
  for (const pieces of [[start + rest], [start, rest]]) {
    const source = new StreamDocumentSource(() =>
      pieces.map((part) => encoder.encode(part)),
    );
    await expect(new RdfXmlSyntaxAdapter().parse(source)).rejects.toMatchObject(
      {
        code: "XML_PARSE_ERROR",
        parserMessage: "Malformed reference",
      },
    );
  }
});

test.each([false, true])(
  "delivers an RDF grammar fault before later XML damage with a deferred provider set to %s",
  async (deferred) => {
    const el = `<r:RDF xmlns:r="${rdf}"><r:about/>`;
    const text = "&name<";
    const encoder = new TextEncoder();
    const { RdfXmlParser } = await import("rdfxml-streaming-parser");
    class DeferredParser extends RdfXmlParser {
      _transform(chunk, encoding, callback) {
        setImmediate(() => super._transform(chunk, encoding, callback));
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({
        RdfXmlParser: deferred ? DeferredParser : RdfXmlParser,
      }),
    });
    for (const pieces of [[el + text], [el, text]]) {
      const source = new StreamDocumentSource(() =>
        pieces.map((part) => encoder.encode(part)),
      );
      await expect(adapter.parse(source)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        parserMessage: expect.stringContaining(
          "Illegal node element name: about",
        ),
      });
    }
  },
);

test("delivers the injected parser's earlier fault before waiting for source cleanup", async () => {
  const { promise: cleanup, resolve: finishCleanup } = Promise.withResolvers();
  const firstChunk = new TextEncoder().encode(
    `<r:RDF xmlns:r="${rdf}"><r:about/>&unfinished<`,
  );
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => import("rdfxml-streaming-parser"),
  });
  const source = new StreamDocumentSource(async function* () {
    try {
      yield firstChunk;
    } finally {
      await cleanup;
    }
  });
  try {
    await expect(
      adapter.parse(source, { timeoutMs: 200 }),
    ).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      parserMessage: expect.stringContaining(
        "Illegal node element name: about",
      ),
    });
  } finally {
    finishCleanup();
  }
});

test("signals producer cancellation before a validated write waits for it", async () => {
  const { RdfXmlParser } = await import("rdfxml-streaming-parser");
  const firstChunk = new TextEncoder().encode(
    `<r:RDF xmlns:r="${rdf}">&unfinished<`,
  );
  let producerSignal;
  const source = new StreamDocumentSource((signal) => {
    producerSignal = signal;
    return [firstChunk];
  });
  class CancellationAwareParser extends RdfXmlParser {
    _transform(chunk, encoding, callback) {
      const read = () => super._transform(chunk, encoding, callback);
      if (producerSignal.aborted) read();
      else producerSignal.addEventListener("abort", read, { once: true });
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: CancellationAwareParser }),
  });
  await expect(adapter.parse(source, { timeoutMs: 200 })).rejects.toMatchObject(
    {
      code: "XML_PARSE_ERROR",
      parserMessage: "Malformed reference",
    },
  );
});

test.each([
  ["", "XML_PARSE_ERROR", "Malformed reference"],
  ["<r:about/>", "OWL_SYNTAX_ERROR", "Illegal node element name: about"],
])(
  "keeps the first diagnostic when producer cancellation closes the writer for %s",
  async (body, code, message) => {
    const { RdfXmlParser } = await import("rdfxml-streaming-parser");
    const bytes = new TextEncoder().encode(
      `<r:RDF xmlns:r="${rdf}">${body}&unfinished<`,
    );
    let writer;
    let writes = 0;
    class ProducerBoundParser extends RdfXmlParser {
      constructor(options) {
        super(options);
        writer = this;
      }

      _transform(chunk, encoding, callback) {
        writes++;
        super._transform(chunk, encoding, callback);
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: ProducerBoundParser }),
    });
    const source = new StreamDocumentSource((signal) => {
      addAbortSignal(signal, writer);
      return [bytes];
    });
    await expect(
      adapter.parse(source, { timeoutMs: 200 }),
    ).rejects.toMatchObject({
      code,
      parserMessage: expect.stringContaining(message),
    });
    expect(writes).toBe(1);
  },
);

test.each([
  ["silently closes a backpressured writer", false, []],
  ["destroys a corked writer", true, ["ERR_STREAM_DESTROYED"]],
  ["destroys a writer that suppresses its close event", false, [], false],
  [
    "asynchronously destroys a writer that suppresses close",
    false,
    [],
    false,
    true,
  ],
])(
  "keeps the XML fault when producer cancellation %s",
  async (
    _description,
    corked,
    expectedAcknowledgements,
    emitClose = true,
    deferred = false,
  ) => {
    const prefix = `<r:RDF xmlns:r="${rdf}">`;
    const bytes = new TextEncoder().encode(prefix + "&unfinished<");
    const { promise: closed, resolve: onClose } = Promise.withResolvers();
    let writer;
    let writes = 0;
    const acknowledgements = [];
    let bufferedOnAbort = false;
    class BufferedWriter extends PassThrough {
      constructor() {
        super({ readableHighWaterMark: 1, emitClose });
        if (corked) this.cork();
        else this.pause();
        this.once("close", onClose);
        writer = this;
      }

      write(chunk, callback) {
        writes++;
        return super.write(chunk, (error) => {
          acknowledgements.push(error?.code);
          callback(error);
        });
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({
        RdfXmlParser: BufferedWriter,
        acknowledgesWrites: true,
      }),
    });
    const source = new StreamDocumentSource((signal) => {
      signal.addEventListener(
        "abort",
        () => {
          const prefixBytes = Buffer.byteLength(prefix);
          bufferedOnAbort = corked
            ? writer.writableCorked === 1 &&
              writer.writableLength === prefixBytes
            : writer.readableFlowing === false &&
              writer.readableLength === prefixBytes;
          if (deferred) queueMicrotask(() => writer.destroy());
          else writer.destroy();
        },
        { once: true },
      );
      return [bytes];
    });

    const failure = await adapter
      .parse(source, { timeoutMs: 200 })
      .catch((cause) => cause);
    if (emitClose) await closed;
    expect(writer.destroyed).toBe(true);
    expect(writes).toBe(1);
    expect(bufferedOnAbort).toBe(true);
    expect(acknowledgements).toEqual(expectedAcknowledgements);
    expect(failure).toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "Malformed reference",
      offset: prefix.length,
    });
  },
);

test.each([
  ["DOM AbortError", () => new DOMException("Producer stopped", "AbortError")],
  ["ordinary Error", () => new Error("Producer stopped")],
])(
  "keeps the first XML fault when producer cancellation emits a synchronous %s",
  async (_description, shutdownError) => {
    let writer;
    let writes = 0;
    let producerAborts = 0;
    class CallbackWriter extends Transform {
      constructor() {
        super();
        writer = this;
      }

      _transform(chunk, encoding, callback) {
        writes++;
        callback();
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: CallbackWriter }),
    });
    const source = new StreamDocumentSource((signal) => {
      signal.addEventListener(
        "abort",
        () => {
          producerAborts++;
          writer.emit("error", shutdownError());
        },
        { once: true },
      );
      return [new TextEncoder().encode("<>")];
    });

    const failure = await adapter
      .parse(source, { timeoutMs: 200 })
      .catch((cause) => cause);
    expect(producerAborts).toBe(1);
    expect(writes).toBe(0);
    expect(failure).toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "The XML start tag has no name",
      offset: 0,
    });
  },
);

test("keeps an independent asynchronous writer AbortError on a string source", async () => {
  const reason = new DOMException(
    "Provider stopped independently",
    "AbortError",
  );
  let written;
  class IndependentWriter extends Transform {
    _transform(chunk, encoding, callback) {
      written = String(chunk);
      queueMicrotask(() => callback(reason));
    }
  }
  const prefix = `<r:RDF xmlns:r="${rdf}">`;
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: IndependentWriter }),
  });
  const failure = await adapter
    .parse(new StringDocumentSource(prefix + "&unfinished<"), {
      timeoutMs: 200,
    })
    .catch((cause) => cause);
  expect(written).toBe(prefix);
  expect(failure).toBe(reason);
});

test.each([
  ["a synchronous acknowledgement", "acknowledged", false],
  ["a recorded grammar error before delayed destruction", "recorded", true],
  [
    "a same-turn grammar error after a cancellation acknowledgement",
    "reported",
    true,
  ],
])(
  "preserves diagnostic precedence for %s",
  async (_description, mode, invalidGrammar) => {
    const grammarError = new Error("Illegal node element name: about");
    const shutdownError = new Error("Producer stopped");
    const { promise: destroyGate, resolve: finishDestroy } =
      Promise.withResolvers();
    const prefix =
      `<r:RDF xmlns:r="${rdf}">` + (invalidGrammar ? "<r:about/>" : "");
    let writer;
    let written;
    let pending;
    let observedRecordedError;
    let acknowledged = false;
    let acknowledgedBeforeAbort = false;
    class TerminalWriter extends Transform {
      constructor() {
        super();
        writer = this;
      }

      write(chunk, callback) {
        written = String(chunk);
        pending = callback;
        if (mode === "acknowledged") {
          callback();
          acknowledged = true;
        }
        return true;
      }

      _destroy(error, callback) {
        if (mode === "recorded") void destroyGate.then(() => callback(error));
        else callback(error);
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({
        RdfXmlParser: TerminalWriter,
        acknowledgesWrites: true,
      }),
    });
    const source = new StreamDocumentSource((signal) => {
      signal.addEventListener(
        "abort",
        () => {
          if (mode === "acknowledged") {
            acknowledgedBeforeAbort = acknowledged;
            writer.emit("error", shutdownError);
          } else if (mode === "recorded") {
            writer.destroy(grammarError);
            observedRecordedError = writer.errored;
          } else {
            pending(signal.reason);
            writer.emit("error", grammarError);
          }
        },
        { once: true },
      );
      return [new TextEncoder().encode(prefix + "&unfinished<")];
    });
    try {
      const failure = await adapter
        .parse(source, { timeoutMs: 200 })
        .catch((cause) => cause);
      expect(written).toBe(prefix);
      if (mode === "acknowledged") expect(acknowledgedBeforeAbort).toBe(true);
      if (mode === "recorded") expect(observedRecordedError).toBe(grammarError);
      expect(failure).toMatchObject(
        invalidGrammar
          ? { code: "OWL_SYNTAX_ERROR", parserMessage: grammarError.message }
          : { code: "XML_PARSE_ERROR", parserMessage: "Malformed reference" },
      );
    } finally {
      finishDestroy();
    }
  },
);

test("reports a provider closing during a valid RDF/XML write as a stream failure", async () => {
  const text = `<r:RDF xmlns:r="${rdf}"/>`;
  let written;
  class ClosingWriter extends Transform {
    _transform(chunk) {
      written = String(chunk);
      this.destroy();
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: ClosingWriter }),
  });
  const failure = await adapter
    .parse(new StringDocumentSource(text), { timeoutMs: 200 })
    .catch((cause) => cause);
  expect(written).toBe(text);
  expect(failure).toMatchObject({
    code: "ERR_STREAM_PREMATURE_CLOSE",
    message: "The RDF/XML provider closed during a write",
  });
});

test("keeps the writer error handled when its failed callback also cancels the byte producer", async () => {
  const text = `<r:RDF xmlns:r="${rdf}"/>`;
  const ioError = Object.assign(new Error("Provider write failed"), {
    code: "EIO",
  });
  const { promise: closed, resolve: onClose } = Promise.withResolvers();
  let writer;
  let written;
  let reachedEof = false;
  let cancelledAfterEof;
  const notifications = [];
  class FailingWriter extends Transform {
    constructor() {
      super();
      writer = this;
      this.once("close", onClose);
      // Observe listener ownership without turning a regression into an
      // uncaught exception in the test runner.
      this.on("error", (error) => {
        notifications.push({ error, handled: this.listenerCount("error") > 1 });
      });
    }

    _transform(chunk, _encoding, callback) {
      written = String(chunk);
      this.failWrite = () => callback(ioError);
    }

    end(...args) {
      const result = super.end(...args);
      setImmediate(this.failWrite);
      return result;
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({
      RdfXmlParser: FailingWriter,
      acknowledgesWrites: true,
    }),
  });
  const source = new StreamDocumentSource(function* (signal) {
    signal.addEventListener(
      "abort",
      () => {
        cancelledAfterEof = reachedEof;
        writer.emit("error", signal.reason);
      },
      { once: true },
    );
    yield new TextEncoder().encode(text);
    reachedEof = true;
  });
  const failure = await adapter
    .parse(source, { timeoutMs: 200 })
    .catch((cause) => cause);
  await closed;
  expect(written).toBe(text);
  expect(cancelledAfterEof).toBe(true);
  expect(failure).toBe(ioError);
  expect(notifications).toEqual([
    { error: ioError, handled: true },
    { error: ioError, handled: true },
  ]);
});

test("waits for a final failed write even if the provider has ended its readable side", async () => {
  const text = `<r:RDF xmlns:r="${rdf}"/>`;
  const ioError = Object.assign(new Error("Final write failed"), {
    code: "EIO",
  });
  const { promise: closed, resolve: onClose } = Promise.withResolvers();
  const lifecycle = [];
  class EarlyEndWriter extends Transform {
    constructor() {
      super();
      this.once("end", () => lifecycle.push("readable end"));
      this.once("close", onClose);
    }

    _transform(chunk, _encoding, callback) {
      lifecycle.push(String(chunk));
      this.push(null);
      setImmediate(() => {
        lifecycle.push("write failed");
        callback(ioError);
      });
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({
      RdfXmlParser: EarlyEndWriter,
      acknowledgesWrites: true,
    }),
  });
  const outcome = await adapter
    .parse(new StringDocumentSource(text), { timeoutMs: 200 })
    .catch((cause) => cause);
  await closed;
  expect(lifecycle).toEqual([text, "readable end", "write failed"]);
  expect(outcome).toBe(ioError);
});

test("remembers a callback-free writer closing synchronously before its drain wait", async () => {
  const prefix = `<r:RDF xmlns:r="${rdf}">`;
  const events = [];
  let writer;
  class ClosingWriter extends EventEmitter {
    constructor() {
      super();
      this.destroyed = false;
      writer = this;
    }

    write(text) {
      events.push(text, "readable end");
      this.emit("end");
      return false;
    }

    end() {}

    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      events.push("close");
      this.emit("close");
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: ClosingWriter }),
  });
  const source = new StreamDocumentSource((signal) => {
    signal.addEventListener("abort", () => writer.destroy(), { once: true });
    return [new TextEncoder().encode(prefix + "</wrong>")];
  });
  const failure = await adapter
    .parse(source, { timeoutMs: 200 })
    .catch((cause) => cause);
  expect(events).toEqual([prefix, "readable end", "close"]);
  expect(failure).toMatchObject({
    code: "XML_PARSE_ERROR",
    parserMessage: "The XML closing tag does not match its open element",
    offset: prefix.length,
  });
});

test("settles an unacknowledged terminal write when the provider closes after readable end", async () => {
  const prefix = `<r:RDF xmlns:r="${rdf}">`;
  const lifecycle = [];
  class ClosingWriter extends Transform {
    constructor() {
      super();
      this.once("end", () => {
        lifecycle.push("readable end");
        this.destroy();
      });
      this.once("close", () => lifecycle.push("close"));
    }

    _transform(chunk) {
      lifecycle.push(String(chunk));
      this.push(null);
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: ClosingWriter }),
  });
  const failure = await adapter
    .parse(new StringDocumentSource(prefix + "</wrong>"), { timeoutMs: 200 })
    .catch((cause) => cause);
  expect(lifecycle).toEqual([prefix, "readable end", "close"]);
  expect(failure).toMatchObject({
    code: "XML_PARSE_ERROR",
    parserMessage: "The XML closing tag does not match its open element",
    offset: prefix.length,
  });
});

test.each([
  ["drain", "", "XML_PARSE_ERROR", "Malformed reference"],
  [
    "error",
    "<r:about/>",
    "OWL_SYNTAX_ERROR",
    "Illegal node element name: about",
  ],
])(
  "awaits %s from a callback-free writer that backpressures a terminal prefix",
  async (event, body, code, message) => {
    const prefix = `<r:RDF xmlns:r="${rdf}">${body}`;
    const { promise: writeTurn, resolve: finishWriteTurn } =
      Promise.withResolvers();
    let offered;
    let consumed;
    const notifications = [];
    class CallbackFreeWriter extends EventEmitter {
      constructor(options) {
        super();
        this.parser = new RdfXmlParser(options);
        this.parser.on("error", (error) => {
          notifications.push("error");
          this.emit("error", error);
        });
      }

      get destroyed() {
        return this.parser.destroyed;
      }

      write(text) {
        offered = text;
        setImmediate(() => {
          try {
            if (this.destroyed) return;
            consumed = text;
            this.parser.write(text);
            if (!this.destroyed) {
              notifications.push("drain");
              this.emit("drain");
            }
          } finally {
            finishWriteTurn();
          }
        });
        return false;
      }

      end() {
        this.parser.end();
      }

      destroy() {
        this.parser.destroy();
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: CallbackFreeWriter }),
    });
    const failure = await adapter
      .parse(new StringDocumentSource(prefix + "&unfinished<"), {
        timeoutMs: 200,
      })
      .catch((cause) => cause);
    expect(offered).toBe(prefix);
    await writeTurn;
    expect({ consumed, notifications, failure }).toMatchObject({
      consumed: prefix,
      notifications: [event],
      failure: { code, parserMessage: expect.stringContaining(message) },
    });
  },
);

test("preserves the XML mismatch when producer cleanup reports an error after a deferred write", async () => {
  const prefix = `<r:RDF xmlns:r="${rdf}">`;
  const bytes = new TextEncoder().encode(prefix + "</wrong>");
  let writer;
  let consumed;
  let acknowledged = false;
  let atWriteReturn;
  let atCancellation;
  const cleanupError = new Error("Producer cleanup failed");
  const { promise: acknowledgement, resolve: acknowledge } =
    Promise.withResolvers();
  class DeferredAcknowledgementWriter extends Transform {
    constructor() {
      super();
      writer = this;
    }

    write(chunk, callback) {
      const acceptsMore = super.write(chunk, (error) => {
        acknowledged = !error;
        acknowledge(acknowledged);
        callback(error);
      });
      atWriteReturn = { consumed, acknowledged };
      return acceptsMore;
    }

    _transform(chunk, _encoding, callback) {
      consumed = String(chunk);
      callback();
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({
      RdfXmlParser: DeferredAcknowledgementWriter,
      acknowledgesWrites: true,
    }),
  });
  const source = new StreamDocumentSource((signal) => {
    signal.addEventListener(
      "abort",
      () => {
        atCancellation = consumed;
        writer.emit("error", cleanupError);
      },
      { once: true },
    );
    return [bytes];
  });
  const failure = await adapter
    .parse(source, { timeoutMs: 200 })
    .catch((cause) => cause);
  expect(atWriteReturn).toEqual({ consumed: prefix, acknowledged: false });
  expect(atCancellation).toBe(prefix);
  expect(await acknowledgement).toBe(true);
  expect(failure).toMatchObject({
    code: "XML_PARSE_ERROR",
    parserMessage: "The XML closing tag does not match its open element",
    offset: prefix.length,
  });
});

test("reports a recorded I/O error after acknowledgement before its error event", async () => {
  const prefix = `<r:RDF xmlns:r="${rdf}">`;
  const ioError = Object.assign(new Error("Provider I/O error"), {
    code: "EIO",
  });
  const { promise: destruction, resolve: finishDestruction } =
    Promise.withResolvers();
  const { promise: closed, resolve: onClose } = Promise.withResolvers();
  let written;
  let recorded;
  let acknowledged = false;
  let emittedError = false;
  class FailingWriter extends Transform {
    constructor() {
      super();
      this.once("error", () => {
        emittedError = true;
      });
      this.once("close", onClose);
    }

    write(chunk, callback) {
      return super.write(chunk, (error) => {
        acknowledged = !error;
        callback(error);
      });
    }

    _transform(chunk, _encoding, callback) {
      written = String(chunk);
      queueMicrotask(() => {
        callback();
        this.destroy(ioError);
        recorded = this.errored;
      });
    }

    _destroy(error, callback) {
      void destruction.then(() => callback(error));
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({
      RdfXmlParser: FailingWriter,
      acknowledgesWrites: true,
    }),
  });
  try {
    const failure = await adapter
      .parse(new StringDocumentSource(prefix + "</wrong>"), { timeoutMs: 200 })
      .catch((cause) => cause);
    expect(written).toBe(prefix);
    expect(acknowledged).toBe(true);
    expect(recorded).toBe(ioError);
    expect(emittedError).toBe(false);
    expect(failure).toBe(ioError);
  } finally {
    finishDestruction();
    if (recorded) await closed;
  }
});

test.each([
  ["string", (text) => new StringDocumentSource(text)],
  [
    "byte stream",
    (text) => streamSource(text, new TextEncoder().encode(text).length),
  ],
])(
  "retains a known XML mismatch when a %s writer silently destroys itself",
  async (_label, open) => {
    const prefix = `<r:RDF xmlns:r="${rdf}">`;
    let written;
    let writer;
    class SilentWriter extends Transform {
      constructor() {
        super({ emitClose: false });
        writer = this;
      }

      _transform(chunk) {
        written = String(chunk);
        this.destroy();
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: SilentWriter }),
    });
    const failure = await adapter
      .parse(open(prefix + "</wrong>"), { timeoutMs: 200 })
      .catch((cause) => cause);
    expect(written).toBe(prefix);
    expect(writer.destroyed).toBe(true);
    expect(failure).toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "The XML closing tag does not match its open element",
      offset: prefix.length,
    });
  },
);

test.each([false, true])(
  "preserves an independently queued writer abort with the XML fault in a separate chunk: %s",
  async (split) => {
    const prefix = `<r:RDF xmlns:r="${rdf}">`;
    const reason = new DOMException(
      "Provider stopped independently",
      "AbortError",
    );
    const encoder = new TextEncoder();
    let written;
    class IndependentWriter extends Transform {
      _transform(chunk) {
        written = String(chunk);
        queueMicrotask(() => this.destroy(reason));
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: IndependentWriter }),
    });
    const chunks = (split ? [prefix, "</wrong>"] : [prefix + "</wrong>"]).map(
      (text) => encoder.encode(text),
    );
    const failure = await adapter
      .parse(new StreamDocumentSource(() => chunks), { timeoutMs: 200 })
      .catch((cause) => cause);
    expect(written).toBe(prefix);
    expect(failure).toBe(reason);
  },
);

test.each([
  [
    "invalid UTF-8 in the input",
    [0xff],
    { message: "The RDF/XML source is not valid UTF-8" },
  ],
  [
    "truncated UTF-8 at EOF",
    [0xe2, 0x82],
    { message: "The RDF/XML source is not valid UTF-8" },
  ],
  [
    "an unclosed element at EOF",
    [],
    { parserMessage: "The XML element is not closed" },
  ],
])(
  "delivers %s while the writer awaits producer cancellation",
  async (_description, suffix, diagnostic) => {
    const prefix = `<r:RDF xmlns:r="${rdf}">`;
    const bytes = Uint8Array.from([
      ...new TextEncoder().encode(prefix),
      ...suffix,
    ]);
    let producerSignal;
    let written;
    let acknowledged = false;
    class CancellationAwareWriter extends Transform {
      _transform(chunk, encoding, callback) {
        written = String(chunk);
        const acknowledge = () => {
          acknowledged = true;
          callback();
        };
        if (producerSignal.aborted) acknowledge();
        else
          producerSignal.addEventListener("abort", acknowledge, { once: true });
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: CancellationAwareWriter }),
    });
    const source = new StreamDocumentSource((signal) => {
      producerSignal = signal;
      return [bytes];
    });
    const failure = await adapter
      .parse(source, { timeoutMs: 200 })
      .catch((cause) => cause);
    expect(written).toBe(prefix);
    expect(acknowledged).toBe(true);
    expect(failure).toMatchObject({
      code: "XML_PARSE_ERROR",
      ...diagnostic,
    });
  },
);

test("keeps an unvalidated reference out of the injected parser's verified prefix", async () => {
  const first = `<r:RDF xmlns:r="${rdf}">&bad\u0001`;
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => import("rdfxml-streaming-parser"),
  });
  const error = {
    code: "XML_PARSE_ERROR",
    parserMessage: "Malformed reference",
  };
  await expect(
    adapter.parse(new StringDocumentSource(first + "<")),
  ).rejects.toMatchObject(error);
  const encoder = new TextEncoder();
  await expect(
    adapter.parse(
      new StreamDocumentSource(() => [
        encoder.encode(first),
        encoder.encode("<"),
      ]),
    ),
  ).rejects.toMatchObject(error);
});

test("keeps the byte producer signal live after successful injected parsing", async () => {
  const bytes = new TextEncoder().encode(`<r:RDF xmlns:r="${rdf}"/>`);
  let producerSignal;
  const source = new StreamDocumentSource((signal) => {
    producerSignal = signal;
    return [bytes];
  });
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => import("rdfxml-streaming-parser"),
  });
  const graph = await adapter.parse(source);
  expect(graph.size).toBe(0);
  expect(producerSignal.aborted).toBe(false);
});

test("rejects an over-limit comment while its delimiter is still pending", async () => {
  const bytes = new TextEncoder().encode(
    "<!--" + "x".repeat(600) + "--><RDF/>",
  );
  let read = 0;
  const source = new StreamDocumentSource(
    function* () {
      for (let offset = 0; offset < bytes.length; offset += 14) {
        const chunk = bytes.subarray(offset, offset + 14);
        read += chunk.length;
        yield chunk;
      }
    },
    { format: "rdfxml" },
  );
  await expect(
    OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
      source,
      { maxExpandedXmlBytes: 90 },
    ),
  ).rejects.toMatchObject({
    code: "RESOURCE_LIMIT_EXCEEDED",
    resource: "maxExpandedXmlBytes",
  });
  expect(read).toBeLessThan(bytes.length);
});

test("cancels the iterator when a source opens after abort", async () => {
  let finishOpen;
  let opened;
  const opening = new Promise((resolve) => {
    opened = resolve;
  });
  let closed;
  const released = new Promise((resolve) => {
    closed = resolve;
  });
  const source = new StreamDocumentSource(() => {
    opened();
    return new Promise((resolve) => {
      finishOpen = resolve;
    });
  });
  const controller = new AbortController();
  const reason = new Error("stop the delayed input");
  const loaded =
    OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
      source,
      { signal: controller.signal },
    );
  await opening;
  controller.abort(reason);
  await expect(loaded).rejects.toBe(reason);
  finishOpen({
    [Symbol.asyncIterator]() {
      return { return: closed };
    },
  });
  await released;
});

test("accepts UTF-8 bytes created in another realm", async () => {
  const input = new TextEncoder().encode('<rdf:RDF xmlns:rdf="' + rdf + '"/>');
  const bytes = runInNewContext("new Uint8Array(input)", { input });
  expect(bytes instanceof Uint8Array).toBe(false);
  const source = new StreamDocumentSource(() => [bytes]);
  await expect(
    OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
      source,
    ),
  ).resolves.toBeDefined();
});

test("uses the same decoded root base to select the ontology in both input forms", async () => {
  const text = `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}" xml:base="https://example.test/?a=1&amp;b=2">
  <owl:Ontology rdf:about=""/>
  <owl:Ontology rdf:about="urn:another"/>
</rdf:RDF>`;
  for (const source of [
    streamSource(text),
    new StringDocumentSource(text, { documentIRI, format: "rdfxml" }),
  ]) {
    const ontology = await OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    }).loadOntologyFromOntologyDocument(source);
    expect(ontology.getOntologyID().ontologyIRI.value).toBe(
      "https://example.test/?a=1&b=2",
    );
  }
});

test("writes the same Functional Syntax in chunks for structural comparison", async () => {
  const manager = OWLManager.createOWLOntologyManager();
  const ontology = await manager.loadOntologyFromOntologyDocument(
    streamSource(
      `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}">
  <owl:Ontology rdf:about="urn:test"/>
  <owl:Class rdf:about="urn:test:Place"/>
</rdf:RDF>`,
    ),
  );
  const complete = new StringDocumentTarget();
  await manager.saveOntology(ontology, OWLDocumentFormats.FUNCTIONAL, complete);
  const observed = [];
  await manager.saveOntology(
    ontology,
    OWLDocumentFormats.FUNCTIONAL,
    new StreamDocumentTarget((chunks) => {
      observed.push(...chunks);
    }),
  );
  expect(Buffer.concat(observed)).toEqual(Buffer.from(complete.toString()));
  for (const invalid of [
    Object.create(StreamDocumentTarget.prototype),
    new Proxy(new StreamDocumentTarget(() => {}), {}),
  ]) {
    await expect(
      manager.saveOntology(ontology, OWLDocumentFormats.FUNCTIONAL, invalid),
    ).rejects.toBeInstanceOf(TypeError);
  }
  await expect(
    manager.saveOntology(
      ontology,
      OWLDocumentFormats.FUNCTIONAL,
      new StreamDocumentTarget(() => {}),
    ),
  ).rejects.toMatchObject({ code: "ONTOLOGY_STORAGE_FAILED" });
});

test("names stream elements up to whitespace, a slash or the tag end", async () => {
  const header = `<?xml version="1.0"?>\n<r:RDF xmlns:r="${rdf}" xmlns:e="urn:batch:">\n`;
  const parse = (element, chunkBytes) =>
    new RdfXmlSyntaxAdapter().parse(
      streamSource(header + element + "\n</r:RDF>\n", chunkBytes),
      new OWLOntologyLoaderConfiguration(),
    );
  const mismatch = "The XML closing tag does not match its open element";
  for (const chunkBytes of [1, 4096]) {
    const graph = await parse(
      '<r:Description r:about="urn:a"><e:v >1</e:v\n><e:w>2</e:w\t></r:Description >',
      chunkBytes,
    );
    expect(graph.size).toBe(2);
    for (const [element, expectedElement, observedElement] of [
      [
        '<r:Description r:about="urn:a"><e:v>1</e:vv></r:Description>',
        "e:v",
        "e:vv",
      ],
      [
        '<r:Description r:about="urn:a"><e:vv>1</e:v></r:Description>',
        "e:vv",
        "e:v",
      ],
      [
        '<r:Description r:about="urn:a"><e:v>1</ e:v></r:Description>',
        "e:v",
        undefined,
      ],
    ]) {
      const error = await parse(element, chunkBytes).catch((cause) => cause);
      expect(error).toMatchObject({
        code: "XML_PARSE_ERROR",
        message: mismatch,
        expectedElement,
      });
      expect(error.observedElement).toBe(observedElement);
    }
    await expect(parse("< e:v>1</e:v>", chunkBytes)).rejects.toMatchObject({
      code: "XML_PARSE_ERROR",
      message: "The XML start tag has no name",
    });
  }
});
