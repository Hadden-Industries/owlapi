import { expect, jest, test } from "@jest/globals";
import {
  StreamDocumentSource,
  StringDocumentSource,
} from "../../../io/index.js";
import { rdfDataFactory } from "../../rdfjs/environment.js";
import { RdfXmlSyntaxAdapter } from "./rdfXmlSyntaxAdapter.js";

const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";

function streamSource(text, size) {
  const bytes = new TextEncoder().encode(text);
  return new StreamDocumentSource(function* () {
    for (let cursor = 0; cursor < bytes.length; cursor += size)
      yield bytes.subarray(cursor, cursor + size);
  });
}

const comparisonDocument = (body, base = "https://books.example/") =>
  `<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:example:\u00a0" xml:base="${base}"><r:Description r:about="urn:catalog">${body}</r:Description></r:RDF>`;

const adapterFor = (Parser) =>
  new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: Parser }),
  });
const inputs = (text) => [
  new StringDocumentSource(text),
  streamSource(text, 1),
  streamSource(text, 3),
];

test("keeps the validated namespace and datatype on actual bound parser instances", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class Plain extends Stock {}
  class Memoized extends Stock {
    get valueToUri() {
      const resolve = super.valueToUri.bind(this);
      Object.defineProperty(this, "valueToUri", { value: resolve });
      return resolve;
    }
  }
  class BothGetters extends Stock {
    get valueToUri() {
      return super.valueToUri.bind(this);
    }
    get uriToNamedNode() {
      return super.uriToNamedNode.bind(this);
    }
  }
  for (const Parser of [
    Plain.bind(null),
    Memoized,
    Memoized.bind(null),
    BothGetters,
  ]) {
    for (const text of inputs(
      comparisonDocument(
        '<ex:label xml:base="types/" r:datatype="/book">Books</ex:label>',
        "example:catalog",
      ),
    )) {
      const [q] = await adapterFor(Parser).parse(text);
      expect(q.predicate.value).toBe("urn:example:\u00a0label");
      expect(q.object.datatype.value).toBe("example:/book");
    }
  }
});

test("keeps otherwise identical property IDs distinct across effective sibling bases", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class Memoized extends Stock {
    get valueToUri() {
      const value = super.valueToUri.bind(this);
      Object.defineProperty(this, "valueToUri", { value });
      return value;
    }
  }
  const text = comparisonDocument(
    '<ex:title xml:base="types/" r:ID="q" r:datatype="book">A</ex:title><ex:label xml:base="other/" r:ID="q">B</ex:label>',
  );
  for (const Parser of [Stock, Memoized, Memoized.bind(null)]) {
    for (const input of inputs(text)) {
      const quads = [...(await adapterFor(Parser).parse(input))];
      const ids = quads
        .filter((q) => q.predicate.value === rdf + "subject")
        .map((q) => q.subject.value)
        .sort();
      expect(ids).toEqual([
        "https://books.example/other/#q",
        "https://books.example/types/#q",
      ]);
      expect(
        quads.find((q) => q.object.value === "A").object.datatype.value,
      ).toBe("https://books.example/types/book");
    }
  }
});

test("uses one property base for RDF IDs with and without a datatype", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class Bound extends Stock {
    get valueToUri() {
      return super.valueToUri.bind(this);
    }
  }
  for (const Parser of [Bound, Stock, Bound.bind(null)]) {
    for (const typed of [
      'r:ID="q" r:datatype="book"',
      'r:datatype="book" r:ID="q"',
    ]) {
      const text = comparisonDocument(
        `<ex:title xml:base="types/" ${typed}>A</ex:title><ex:label xml:base="types/" r:ID="q">B</ex:label>`,
      );
      for (const source of inputs(text))
        await expect(adapterFor(Parser).parse(source)).rejects.toMatchObject({
          parserMessage: expect.stringContaining(
            "https://books.example/types/#q",
          ),
        });
    }
  }
});

test("honors temporary effective bases and explicit intermediate nodes and callback arguments", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class Decorated extends Stock {
    get valueToUri() {
      return (value, frame) => {
        if (value === "book") {
          const prior = frame.baseIRI;
          frame.baseIRI = "https://subclass.example/";
          try {
            return super.valueToUri(value, frame);
          } finally {
            frame.baseIRI = prior;
          }
        }
        if (value === "..//books") {
          const seed = this.uriToNamedNode("example://books");
          return this.uriToNamedNode(seed.value + "#kind");
        }
        if (value === "custom")
          return this.uriToNamedNode("urn:book", "datatype");
        return super.valueToUri(value, frame);
      };
    }
    uriToNamedNode(value, kind) {
      return super.uriToNamedNode(
        kind === "datatype" ? value + ":type" : value,
      );
    }
  }
  const text = comparisonDocument(
    '<ex:a xml:base="types/" r:datatype="book">a</ex:a><ex:b xml:base="example:/catalog/index" r:datatype="..//books">b</ex:b><ex:c r:datatype="custom">c</ex:c>',
  );
  for (const Parser of [Decorated, Decorated.bind(null)])
    for (const source of inputs(text)) {
      const quads = [...(await adapterFor(Parser).parse(source))];
      expect(quads.map((q) => q.object.datatype.value)).toEqual([
        "https://subclass.example/book",
        "example://books#kind",
        "urn:book:type",
      ]);
    }
});

test("preserves SAX receivers and multiple writes per event for bound and ordinary subclasses", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class Decorated extends Stock {
    attachSaxListeners() {
      super.attachSaxListeners();
      const parser = this;
      this.saxParser.on("text", function (text) {
        parser.onText(this === undefined ? text : "wrong");
      });
      this.saxParser.on("cdata", function (text) {
        if (this !== parser.saxParser) throw new Error("wrong CDATA receiver");
        for (const part of text) parser.onText(part.toUpperCase());
      });
    }
  }
  for (const Parser of [Decorated.bind(null), Decorated])
    for (const source of inputs(
      comparisonDocument("<ex:a>a<![CDATA[bc]]>d</ex:a>"),
    )) {
      const [q] = await adapterFor(Parser).parse(source);
      expect(q.object.value).toBe("aBCd");
    }
});

test.each(["accumulated", "accessor", "sealed"])(
  "preserves %s property text through the actual provider",
  async (kind) => {
    const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
    class Decorated extends Stock {
      onTagProperty(tag, frame, parent) {
        super.onTagProperty(tag, frame, parent);
        if (kind === "accessor") {
          let current;
          Object.defineProperty(frame, "text", {
            get() {
              return current;
            },
            set(value) {
              current = value;
            },
          });
        }
      }
      onText(text) {
        const frame = this.activeTagStack.at(-1);
        super.onText(
          kind === "accumulated" ? (frame?.text ?? "") + text : text,
        );
        if (kind === "sealed" && frame?.text) Object.seal(frame);
      }
    }
    for (const Parser of [Decorated, Decorated.bind(null)])
      for (const source of inputs(
        comparisonDocument("<ex:a>a<![CDATA[bc]]>d</ex:a>"),
      )) {
        const [q] = await adapterFor(Parser).parse(source);
        expect(q.object.value).toBe("abcd");
      }
  },
);

test("normalizes the maintained provider's RDF/JS quads independently of XMLLiteral handling", async () => {
  const normalizer = jest.spyOn(rdfDataFactory, "fromQuad");
  const text = `<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:example:"><r:Description r:about="urn:catalog"><ex:label>Catalog</ex:label></r:Description></r:RDF>`;
  try {
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => import("rdfxml-streaming-parser"),
    });
    const [quad] = await adapter.parse(new StringDocumentSource(text));
    expect(quad.object.value).toBe("Catalog");
    const literals = normalizer.mock.calls.map(([input]) => input.object.value);
    expect(literals).toEqual(["Catalog"]);
    normalizer.mockClear();
    await new RdfXmlSyntaxAdapter().parse(new StringDocumentSource(text));
    expect(normalizer).not.toHaveBeenCalled();
  } finally {
    normalizer.mockRestore();
  }
});

test("forwards the SAX close-tag argument to the maintained parser subclass", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  const closed = [];
  class CloseObserver extends Stock {
    onCloseTag(tag) {
      closed.push(tag?.name);
      return super.onCloseTag(tag);
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: CloseObserver }),
  });
  const text = `<r:RDF xmlns:r="${rdf}"><r:Description r:about="urn:catalog"/></r:RDF>`;
  await adapter.parse(streamSource(text, 7));
  expect(closed).toEqual(["r:Description", "r:RDF"]);
});

test("forwards the maintained subclass's transform callback data", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class CallbackData extends Stock {
    _transform(chunk, encoding, callback) {
      return super._transform(chunk, encoding, (error) => {
        if (error) return callback(error);
        const { dataFactory } = this;
        callback(
          null,
          dataFactory.quad(
            dataFactory.namedNode("urn:catalog"),
            dataFactory.namedNode("urn:example:label"),
            dataFactory.literal("Catalog"),
          ),
        );
      });
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: CallbackData }),
  });
  const text = `<r:RDF xmlns:r="${rdf}"/>`;
  const [quad] = await adapter.parse(new StringDocumentSource(text));
  expect(quad?.object?.value).toBe("Catalog");
});

test("allows a subclass to resolve its defaults before the wrapper is initialized", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  const defaults = [];
  class Defaults extends Stock {
    defaultType = this.valueToUri("book", {
      baseIRI: "https://default.example/",
    });
    constructor(options) {
      super(options);
      defaults.push(
        this.defaultType.value,
        this.valueToUri("label", { baseIRI: "https://default.example/" }).value,
      );
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: Defaults }),
  });
  await adapter.parse(streamSource(`<r:RDF xmlns:r="${rdf}"/>`, 3));
  expect(defaults).toEqual([
    "https://default.example/book",
    "https://default.example/label",
  ]);
});

test("respects a decorator's changed base when calling the bound inherited resolver", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class Decorated extends Stock {
    constructor(options) {
      super(options);
      const resolve = this.valueToUri.bind(this);
      this.valueToUri = (value, frame) => {
        if (value === "book" || value === "example:/catalog/..//books")
          frame.baseIRI = "https://subclass.example/";
        return resolve(value, frame);
      };
    }
  }
  const text = `<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:example:"><r:Description r:about="urn:catalog"><ex:label xml:base="https://books.example/types/" r:datatype="book">Catalog</ex:label><ex:title xml:base="https://books.example/types/" r:datatype="title">Title</ex:title><ex:category r:datatype="example:/catalog/..//books">Books</ex:category></r:Description></r:RDF>`;
  for (const Parser of [Stock, Decorated]) {
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: Parser }),
    });
    for (const source of [
      new StringDocumentSource(text),
      streamSource(text, 3),
    ]) {
      const quads = [...(await adapter.parse(source))];
      expect(quads.map((q) => q.object.datatype.value)).toEqual([
        Parser === Stock
          ? "https://books.example/types/book"
          : "https://subclass.example/book",
        "https://books.example/types/title",
        "example:/.//books",
      ]);
    }
  }
});

test("pairs validated expanded names on regular and self-closing SAX callbacks", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  const names = [];
  class Observer extends Stock {
    opened = [];
    onTag(tag) {
      this.opened.push(tag);
      return super.onTag(tag);
    }
    onCloseTag(tag) {
      const opening = this.opened.pop();
      if (tag.name.startsWith("ex:"))
        names.push([opening.uri, tag.uri, tag === opening]);
      return super.onCloseTag(tag);
    }
  }
  const namespace = "urn:example:\u00a0";
  const text = `<r:RDF xmlns:r="${rdf}" xmlns:ex="${namespace}"><r:Description r:about="urn:catalog"><ex:label>Catalog</ex:label><ex:title/></r:Description></r:RDF>`;
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: Observer }),
  });
  for (const source of [
    new StringDocumentSource(text),
    streamSource(text, 1),
  ]) {
    names.length = 0;
    await adapter.parse(source);
    expect(names).toEqual([
      [namespace, namespace, true],
      [namespace, namespace, true],
    ]);
  }
});

test("retains registered comparison text callbacks and prior property text", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class Decorated extends Stock {
    attachSaxListeners() {
      super.attachSaxListeners();
      this.saxParser.on("cdata", (text) => this.onText(text.toUpperCase()));
    }
    onText(text) {
      const prior = this.activeTagStack.at(-1)?.text;
      if (text === "skip") return;
      super.onText(prior?.endsWith(" ") ? text.trimStart() : text);
    }
  }
  const text = `<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:example:"><r:Description r:about="urn:catalog"><ex:label>a <![CDATA[ b]]></ex:label><ex:title>a<!--more-->skip<!--end-->b</ex:title></r:Description></r:RDF>`;
  for (const Parser of [Decorated, Decorated.bind(null)]) {
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: Parser }),
    });
    for (const input of [
      new StringDocumentSource(text),
      streamSource(text, 1),
    ]) {
      const values = [...(await adapter.parse(input))].map(
        (quad) => quad.object.value,
      );
      expect(values).toEqual(["a B", "ab"]);
    }
  }
});

test("keeps memoized property resolution and explicit getter terms distinct", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  const calls = [];
  class Bound extends Stock {
    get valueToUri() {
      return super.valueToUri.bind(this);
    }
    uriToNamedNode(value) {
      calls.push(value);
      return super.uriToNamedNode(value);
    }
  }
  class Memoized extends Stock {
    get valueToUri() {
      const resolver = super.valueToUri.bind(this);
      Object.defineProperty(this, "valueToUri", { value: resolver });
      return resolver;
    }
  }
  class Mapped extends Stock {
    get valueToUri() {
      return (value, frame) =>
        value === "..//books"
          ? this.dataFactory.namedNode("example://books")
          : super.valueToUri(value, frame);
    }
  }
  for (const [Parser, base, value, expected] of [
    [
      Memoized,
      "https://example.org/types/",
      "entry",
      "https://example.org/types/entry",
    ],
    [Mapped, "example:/catalog/index", "..//books", "example://books"],
    [Bound, "example:catalog", "./book", "example:book"],
  ]) {
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: Parser }),
    });
    const text = `<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:example:"><r:Description r:about="urn:catalog"><ex:title xml:base="${base}" r:datatype="${value}">Book</ex:title></r:Description></r:RDF>`;
    for (const input of [
      new StringDocumentSource(text),
      streamSource(text, 3),
    ]) {
      calls.length = 0;
      const [q] = await adapter.parse(input);
      expect(q.object.datatype.value).toBe(expected);
      if (Parser === Bound)
        expect(calls.filter((v) => v.startsWith("example:"))).toEqual([
          expected,
        ]);
    }
  }
});

test("keeps a getter-bound comparison resolver on validated datatype input", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class GetterBound extends Stock {
    bound = super.valueToUri.bind(this);
    get valueToUri() {
      return this.bound;
    }
  }
  const adapter = new RdfXmlSyntaxAdapter({
    loadImplementation: () => ({ RdfXmlParser: GetterBound }),
  });
  const text = `<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:example:"><r:Description r:about="urn:catalog"><ex:label xml:base="example:catalog" r:datatype="./book">Catalog</ex:label></r:Description></r:RDF>`;
  for (const input of [new StringDocumentSource(text), streamSource(text, 3)]) {
    const [quad] = await adapter.parse(input);
    expect(quad.object.datatype.value).toBe("example:book");
  }
});

test("keeps validated SAX events and lexical arguments for accessor-backed comparison methods", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class GetterBound extends Stock {
    bound = super.valueToUri.bind(this);
    get valueToUri() {
      return this.bound;
    }
  }
  class Getter extends Stock {
    get valueToUri() {
      return super.valueToUri;
    }
  }
  class Custom extends Stock {
    get valueToUri() {
      return (value, frame) =>
        value === "book" && frame.baseIRI === "https://example.org/types/"
          ? this.uriToNamedNode("urn:types:custom")
          : super.valueToUri(value, frame);
    }
  }
  const doc = (body) =>
    `<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:example:\u00a0"><r:Description r:about="urn:catalog">${body}</r:Description></r:RDF>`;
  const text = doc(
    '<ex:label>A<![CDATA[B]]>C</ex:label><ex:title xml:base="example:/catalog/index" r:datatype="..//books">Book</ex:title><ex:value xml:base="https://example.org/types/" r:datatype="book">Entry</ex:value><ex:xml r:parseType="Literal"><b z="two" a="one"/></ex:xml>',
  );
  const bad = doc(
    '<ex:label xml:base="https://example.org/types/" ex:other="value" r:datatype="entry">Catalog</ex:label>',
  );
  for (const Parser of [GetterBound, Getter, Custom]) {
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: Parser }),
    });
    for (const input of [
      new StringDocumentSource(text),
      streamSource(text, 3),
    ]) {
      const [a, b, c, d] = await adapter.parse(input);
      expect(a.predicate.value).toBe("urn:example:\u00a0label");
      expect(a.object.value).toBe("ABC");
      expect(b.object.datatype.value).toBe("example:/.//books");
      expect(c.object.datatype.value).toBe(
        Parser === Custom
          ? "urn:types:custom"
          : "https://example.org/types/book",
      );
      expect(d.object.value).toBe('<b a="one" z="two"></b>');
    }
    await expect(
      adapter.parse(streamSource(bad, 3), { sourceLocations: true }),
    ).rejects.toMatchObject({
      parserMessage: expect.stringContaining("rdf:datatype (entry)"),
    });
  }
});

test("resolves once through an inherited bound RDF/XML resolver and preserves a custom resolver", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class BoundResolution extends Stock {
    constructor(options) {
      super(options);
      this.valueToUri = this.valueToUri.bind(this);
    }
  }
  class Lazy extends Stock {
    #bound;
    get valueToUri() {
      return (this.#bound ??= super.valueToUri.bind(this));
    }
  }
  class MethodOverride extends Lazy {
    valueToUri(value, frame) {
      return value === "..//books"
        ? this.uriToNamedNode("urn:types:override")
        : super.valueToUri(value, frame);
    }
  }
  class CustomResolution extends BoundResolution {
    static RDF = Stock.RDF;
    valueToUri(value, frame) {
      return value === "..//books"
        ? this.uriToNamedNode("urn:types:books")
        : super.valueToUri(value, frame);
    }
  }
  const text = `<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:example:"><r:Description r:about="urn:catalog"><ex:label xml:base="example:/catalog/index" r:datatype="..//books">Catalog</ex:label></r:Description></r:RDF>`;
  for (const [Parser, expected] of [
    [BoundResolution, "example:/.//books"],
    [CustomResolution, "urn:types:books"],
    [MethodOverride, "urn:types:override"],
  ]) {
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: Parser }),
    });
    const [quad] = await adapter.parse(streamSource(text, 7));
    expect(quad.object.datatype.value).toBe(expected);
  }
});
