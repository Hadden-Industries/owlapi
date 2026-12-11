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
