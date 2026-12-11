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

test("resolves once through an inherited bound RDF/XML resolver and preserves a custom resolver", async () => {
  const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
  class BoundResolution extends Stock {
    constructor(options) {
      super(options);
      this.valueToUri = this.valueToUri.bind(this);
    }
  }
  class CustomResolution extends BoundResolution {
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
  ]) {
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: Parser }),
    });
    const [quad] = await adapter.parse(streamSource(text, 7));
    expect(quad.object.datatype.value).toBe(expected);
  }
});
