import { expect, test } from "@jest/globals";
import { StreamDocumentSource } from "../../../io/streamDocumentSource.js";
import { StringDocumentSource } from "../../../io/stringDocumentSource.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/owlOntologyLoaderConfiguration.js";
import { readSourceStatementCount } from "../../rdfjs/sourceStatementCount.js";
import { RdfXmlSyntaxAdapter } from "./rdfXmlSyntaxAdapter.js";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const header =
  '<?xml version="1.0"?>\n<!--original prolog-->\n<r:RDF xmlns:r="' +
  rdf +
  '" xmlns:e="urn:batch:" xml:base="https://example.org/batch/">\n';
const footer = "\n</r:RDF>\n<!--original epilog-->";
const property =
  '<e:list r:parseType="Collection"><r:Description r:about="member"/></e:list><e:item r:parseType="Resource"><e:v>ok</e:v></e:item>';
const body = Array.from(
  { length: 1000 },
  (_, id) =>
    '<r:Description r:about="id' + id + '">' + property + "</r:Description>\n",
).join("");
const fallback = () =>
  new RdfXmlSyntaxAdapter({
    loadImplementation: () => import("rdfxml-streaming-parser"),
  });

// Each list cell and parseType Resource in this fixture has exactly one
// named incoming edge. Use that edge to align the two providers' blanks
// independently of the order in which either provider emitted statements.
const graphTerms = (dataset, unordered) => {
  const blanks = new Map();
  for (const { subject, predicate, object } of dataset) {
    if (object.termType === "BlankNode")
      blanks.set(object.value, [subject.value, predicate.value]);
  }
  expect(blanks.size).toBe(2000);
  expect(
    // json-identity-contract: ordered-tuple; owner: RDF/XML preparation tests; reason: A named subject and predicate form a directed incoming edge that identifies one blank.
    new Set([...blanks.values()].map((edge) => JSON.stringify(edge))).size,
  ).toBe(2000);
  const value = (term) => {
    if (term.termType !== "BlankNode")
      return [
        term.termType,
        term.value,
        term.language,
        term.datatype?.value,
        term.direction,
      ];
    if (!blanks.has(term.value)) throw new Error("Missing RDF/XML owner");
    return ["BlankNode", blanks.get(term.value)];
  };
  const rows = [...dataset].map((q) =>
    JSON.stringify([q.subject, q.predicate, q.object, q.graph].map(value)),
  );
  return unordered ? rows.sort() : rows;
};

test.each([
  ["java-owlapi-5.5.1", "compatible"],
  ["java-owlapi-5.5.1", "strict"],
  ["java-owlapi-5.5.1", "preserve"],
  ["normative-v1", "compatible"],
])(
  "%s retains ordinary RDF/XML parse types under the authored root (%s)",
  async (behaviorProfileId, parsingMode) => {
    const xml = header + body + footer;
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId,
      parsingMode,
    });
    const source = new StringDocumentSource(xml);
    const actual = await new RdfXmlSyntaxAdapter().parse(source, config);
    const expected = await fallback().parse(source, config);
    try {
      expect(expected.size).toBe(5000);
      // Released OWLAPI additionally types every list cell. The comparison
      // parser supplies just the five shared statements per description.
      const java = behaviorProfileId === "java-owlapi-5.5.1";
      const tracked = java && parsingMode === "compatible";
      expect(actual.size).toBe(java ? 6000 : 5000);
      expect(readSourceStatementCount(actual)).toBe(actual.size);
      expect(readSourceStatementCount(expected)).toBe(5000);
      expect(actual.capturesJavaOccurrences).toBe(tracked);
      expect(expected.capturesJavaOccurrences).toBe(tracked);
      const quads = [...actual];
      const types = quads.filter(
        ({ predicate }) => predicate.value === rdf + "type",
      );
      const heads = quads.filter(
        ({ predicate }) => predicate.value === "urn:batch:list",
      );
      expect(heads).toHaveLength(1000);
      expect(
        types.map(({ subject, object, graph }) => [
          subject,
          object.termType,
          object.value,
          graph.termType,
        ]),
      ).toEqual(
        java
          ? heads.map(({ object }) => [
              object,
              "NamedNode",
              rdf + "List",
              "DefaultGraph",
            ])
          : [],
      );
      expect(
        graphTerms(
          quads.filter(({ predicate }) => predicate.value !== rdf + "type"),
          tracked,
        ),
      ).toEqual(graphTerms(expected, tracked));
      if (tracked) {
        // Check physical events independently of compact dataset iteration.
        // A native Java list emits first and type before the owner's link.
        const events = [...actual.javaEvents()];
        expect(events).toHaveLength(6000);
        expect(events.map((e) => e.position)).toEqual(
          Array.from({ length: 6000 }, (_, i) => i + 1),
        );
        expect(events.map((e) => e.row)).toEqual(
          Array.from({ length: 6000 }, (_, i) => i),
        );
        const records = events.map(({ quad }) => [
          quad.subject.value,
          quad.predicate.value,
          quad.object.value,
        ]);
        const base = "https://example.org/batch/";
        const allocations = [...actual.javaBlankAllocations()];
        expect(allocations).toHaveLength(2000);
        const sourceOrder = [];
        const physical = [];
        for (let i = 0; i < 1000; i++) {
          const owner = base + "id" + i;
          const cell = allocations[2 * i].term.value;
          const item = allocations[2 * i + 1].term.value;
          sourceOrder.push(
            "urn:batch:list",
            rdf + "first",
            rdf + "rest",
            "urn:batch:item",
            "urn:batch:v",
          );
          physical.push(
            [cell, rdf + "first", base + "member"],
            [cell, rdf + "type", rdf + "List"],
            [owner, "urn:batch:list", cell],
            [cell, rdf + "rest", rdf + "nil"],
            [owner, "urn:batch:item", item],
            [item, "urn:batch:v", "ok"],
          );
        }
        expect(
          [...expected.javaEvents()].map(({ quad }) => quad.predicate.value),
        ).toEqual(sourceOrder);
        expect(records).toEqual(physical);
      }
    } finally {
      actual.release();
      expected.release();
    }
  },
);

test("preserves byte-source I/O errors in both maintained RDF/XML paths", async () => {
  const failure = Object.assign(new Error("The document source failed"), {
    code: "EIO",
  });
  const encoder = new TextEncoder();
  for (const adapter of [new RdfXmlSyntaxAdapter(), fallback()]) {
    const openingFailure = new StreamDocumentSource(() => {
      throw failure;
    });
    const readingFailure = new StreamDocumentSource(function* () {
      yield encoder.encode(header);
      throw failure;
    });
    await expect(adapter.parse(openingFailure)).rejects.toBe(failure);
    await expect(adapter.parse(readingFailure)).rejects.toBe(failure);
  }
});

test("reads string source getters synchronously and reuses their original values", async () => {
  const reads = [];
  const xml = header + body + footer;
  const source = {
    getText() {
      reads.push("text");
      return xml;
    },
    getDocumentIRI() {
      reads.push("document");
      return {
        get value() {
          reads.push("value");
          return "https://example.org/retrieved";
        },
      };
    },
  };
  const pending = new RdfXmlSyntaxAdapter().parse(source);
  expect(reads).toEqual(["text", "document", "value"]);
  await pending;
  expect(reads).toEqual(["text", "document", "value"]);
});

test("enforces Java's name limit after many previously read elements", async () => {
  const longName = "n".repeat(1001);
  const xml =
    header +
    body +
    '<r:Description r:about="late"><e:' +
    longName +
    ">v</e:" +
    longName +
    "></r:Description>" +
    footer;
  const config = new OWLOntologyLoaderConfiguration({
    behaviorProfileId: "java-owlapi-5.5.1",
    sourceLocations: true,
  });
  for (const adapter of [fallback(), new RdfXmlSyntaxAdapter()]) {
    await expect(
      adapter.parse(new StringDocumentSource(xml), config),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxXmlNameCodeUnits",
      limit: 1000,
      observed: 1001,
    });
  }
});

test("retains global entity budgets and the original XML for literal canonicalization", async () => {
  const xml =
    header +
    body +
    '<r:Description r:about="literal"><e:value r:parseType="Other"><e:child/></e:value></r:Description>' +
    footer;
  const graph = await new RdfXmlSyntaxAdapter().parse(
    new StringDocumentSource(xml),
  );
  expect(
    [...graph].some(
      ({ object }) =>
        object.datatype?.value === rdf + "XMLLiteral" &&
        object.value === '<e:child xmlns:e="urn:batch:"></e:child>',
    ),
  ).toBe(true);
  await expect(
    new RdfXmlSyntaxAdapter().parse(
      new StringDocumentSource(header + body + footer),
      new OWLOntologyLoaderConfiguration({ maxExpandedXmlBytes: 150_000 }),
    ),
  ).rejects.toMatchObject({
    code: "RESOURCE_LIMIT_EXCEEDED",
    resource: "maxExpandedXmlBytes",
  });
});

test("reports the authored line, column and offset of a late mismatched end tag", async () => {
  const xml = header + body + "<r:Description></r:Seq>" + footer;
  const offset = xml.indexOf("</r:Seq>");
  const line = xml.slice(0, offset).split("\n").length;
  const config = new OWLOntologyLoaderConfiguration({ sourceLocations: true });
  for (const adapter of [fallback(), new RdfXmlSyntaxAdapter()]) {
    await expect(
      adapter.parse(new StringDocumentSource(xml), config),
    ).rejects.toMatchObject({
      code: "XML_PARSE_ERROR",
      line,
      column: 16,
      offset,
      expectedElement: "r:Description",
      observedElement: "r:Seq",
    });
  }
});

test("reports line-one positions inside a literal on a standalone RDF node", async () => {
  const xml = `<r:Description xmlns:r="${rdf}" xmlns:e="urn:batch:" r:about="urn:resource"><e:content r:parseType="Literal"><b></c></e:content></r:Description>`;
  const offset = xml.indexOf("</c>");
  const config = new OWLOntologyLoaderConfiguration({ sourceLocations: true });
  const bytes = new TextEncoder().encode(xml);
  for (const adapter of [fallback(), new RdfXmlSyntaxAdapter()]) {
    let opens = 0;
    const stream = new StreamDocumentSource(function* () {
      opens++;
      for (let index = 0; index < bytes.length; index += 7)
        yield bytes.subarray(index, index + 7);
    });
    for (const source of [new StringDocumentSource(xml), stream]) {
      await expect(adapter.parse(source, config)).rejects.toMatchObject({
        code: "XML_PARSE_ERROR",
        parserMessage: "The XML closing tag does not match its open element",
        line: 1,
        column: offset + 1,
        offset,
        expectedElement: "b",
        observedElement: "c",
      });
    }
    expect(opens).toBe(1);
  }
});

test("preserves XML 1.0 line separators in RDF/XML literal values across source forms", async () => {
  const content = "<b>line\u2028separator</b>";
  const xml = `${header}<r:Description r:about="urn:subject"><e:value r:parseType="Literal">${content}</e:value></r:Description>${footer}`;
  const bytes = new TextEncoder().encode(xml);
  for (const source of [
    new StringDocumentSource(xml),
    new StreamDocumentSource(bytes),
    new StreamDocumentSource(() =>
      (function* () {
        for (let offset = 0; offset < bytes.length; offset++)
          yield bytes.subarray(offset, offset + 1);
      })(),
    ),
  ]) {
    const graph = await new RdfXmlSyntaxAdapter().parse(source);
    const [quad] = [...graph];
    expect(quad.object.value).toBe(content);
    expect(quad.object.datatype.value).toBe(rdf + "XMLLiteral");
  }
});

test("rejects a second encoding signature in all RDF/XML source forms", async () => {
  const xml = `\uFEFF\uFEFF<r:RDF xmlns:r="${rdf}"/>`;
  const bytes = new TextEncoder().encode(xml);
  for (const source of [
    new StringDocumentSource(xml),
    new StreamDocumentSource(bytes),
    new StreamDocumentSource(() => [bytes]),
  ]) {
    await expect(new RdfXmlSyntaxAdapter().parse(source)).rejects.toMatchObject(
      {
        code: "XML_PARSE_ERROR",
        line: 1,
        column: 1,
        offset: 0,
      },
    );
  }
});

test("controls positions on unterminated XML through sourceLocations", async () => {
  const xml = `<r:RDF xmlns:r="${rdf}">\r\n<!-- unfinished`;
  const bytes = new TextEncoder().encode(xml);
  const adapter = new RdfXmlSyntaxAdapter();
  for (const sourceLocations of [false, true]) {
    const stream = new StreamDocumentSource(() => [bytes]);
    const error = await adapter
      .parse(stream, { sourceLocations })
      .catch((cause) => cause);
    expect(error).toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "The XML markup is not terminated",
    });
    if (sourceLocations)
      expect(error).toMatchObject({
        line: 2,
        column: 1,
        offset: xml.indexOf("<!--"),
      });
    else
      for (const field of ["line", "column", "offset"])
        expect(error).not.toHaveProperty(field);
  }
});

test("reports the earliest RDF/XML fault before a later expanded-byte limit", async () => {
  const text = `<r:RDF xmlns:r="${rdf}"><r:Description></bad>${" ".repeat(60)}</r:RDF>`;
  for (const chunkSize of [8, 65_536]) {
    await expect(
      new RdfXmlSyntaxAdapter({ chunkSize }).parse(
        new StringDocumentSource(text),
        { maxExpandedXmlBytes: 110 },
      ),
    ).rejects.toMatchObject({
      code: "XML_PARSE_ERROR",
      offset: text.indexOf("</bad>"),
      expectedElement: "r:Description",
      observedElement: "bad",
    });
  }
});

test("reports expanded RDF/XML name limits at the document position", async () => {
  const markup = "<" + "n".repeat(1_001) + "/>";
  const root = `<r:RDF xmlns:r="${rdf}">`;
  const expandedPrefix = "\n" + root + "\n  ";
  const text = `<!DOCTYPE r:RDF [<!ENTITY item "${markup}">]>\n${root}\n  &item;\n</r:RDF>`;
  for (const chunkSize of [1, 32, 65_536]) {
    await expect(
      new RdfXmlSyntaxAdapter({ chunkSize }).parse(
        new StringDocumentSource(text),
        { behaviorProfileId: "java-owlapi-5.5.1" },
      ),
    ).rejects.toMatchObject({
      resource: "maxXmlNameCodeUnits",
      observed: 1_001,
      line: 3,
      column: 1_004,
      offset: expandedPrefix.length + 1_001,
    });
  }
});

test.each([
  ["a valid default", "ok"],
  ["a malformed default", "&unfinished"],
])("checks the authored DTD attribute name before %s", async (_name, value) => {
  const first = "<r:Description/>";
  const root = `<r:RDF xmlns:r="${rdf}">`;
  const longName = "a".repeat(1005);
  const declaration =
    `<!DOCTYPE r:RDF [<!ENTITY first "${first}">` +
    `<!ATTLIST r:Description ${longName} CDATA "v" bad CDATA "${value}">]>`;
  const before = declaration + root + "&first;";
  const after = "<r:Description/></r:RDF>";
  const encoder = new TextEncoder();
  for (const source of [
    new StringDocumentSource(before + after),
    new StreamDocumentSource(() => [
      encoder.encode(before),
      encoder.encode(after),
    ]),
  ]) {
    await expect(
      new RdfXmlSyntaxAdapter().parse(source, {
        behaviorProfileId: "java-owlapi-5.5.1",
        sourceLocations: true,
      }),
    ).rejects.toMatchObject({
      resource: "maxXmlNameCodeUnits",
      limit: 1000,
      observed: longName.length,
    });
  }
});

test("reports the document offset of rejected entity markup in an RDF/XML attribute", async () => {
  const root = `<r:RDF xmlns:r="${rdf}">\n  <r:Description r:about="&item;"/>\n</r:RDF>`;
  const text = '<!DOCTYPE r:RDF [<!ENTITY item "<element/>">]>\n' + root;
  const offset = ("\n" + root).indexOf("&item;");
  for (const chunkSize of [1, 16, 65_536]) {
    await expect(
      new RdfXmlSyntaxAdapter({ chunkSize }).parse(
        new StringDocumentSource(text),
        { sourceLocations: true },
      ),
    ).rejects.toMatchObject({
      code: "XML_PARSE_ERROR",
      message: "An XML entity used in an attribute contains markup",
      offset,
    });
  }
});
