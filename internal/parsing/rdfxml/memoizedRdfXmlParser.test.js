import { createRequire } from "node:module";
import { describe, expect, test } from "@jest/globals";
import { RdfXmlParser } from "rdfxml-streaming-parser";
import {
  memoizedRdfXmlParser,
  resolvesToItself,
} from "./memoizedRdfXmlParser.js";

const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";

// Count the provider's own IRI work beneath the memoizing subclass.
class CountingParser extends RdfXmlParser {
  resolutions = [];
  validations = [];
  valueToUri(value, activeTag) {
    this.resolutions.push(`${activeTag.baseIRI}|${value}`);
    return super.valueToUri(value, activeTag);
  }
  uriToNamedNode(uri) {
    this.validations.push(uri);
    return super.uriToNamedNode(uri);
  }
}

function parse(Parser, text, options = {}) {
  const parser = new Parser({
    baseIRI: "https://example.org/base/doc",
    trackPosition: true,
    ...options,
  });
  const quads = [];
  return new Promise((resolve) => {
    parser.on("data", (quad) => quads.push(quad));
    parser.on("error", (error) => resolve({ parser, quads, error }));
    parser.on("end", () => resolve({ parser, quads }));
    parser.write(text);
    parser.end();
  });
}

const document = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="${rdf}" xmlns:ex="https://example.org/ns#">
  <rdf:Description rdf:about="#a">
    <ex:knows rdf:resource="#b"/>
    <ex:knows rdf:resource="#b"/>
    <ex:age rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">1</ex:age>
  </rdf:Description>
  <rdf:Description rdf:about="#b">
    <ex:knows rdf:resource="#a"/>
    <ex:age rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">2</ex:age>
  </rdf:Description>
  <rdf:Description rdf:about="other" xml:base="https://example.org/elsewhere/">
    <ex:knows rdf:resource="#b"/>
  </rdf:Description>
</rdf:RDF>`;

const termValues = (quads) =>
  quads.map((quad) =>
    [quad.subject, quad.predicate, quad.object, quad.graph]
      .map((term) => `${term.termType}:${term.value}`)
      .join(" "),
  );

describe("memoized RDF/XML parser", () => {
  test("emits the same quads as the provider", async () => {
    const stock = await parse(RdfXmlParser, document);
    const memoized = await parse(memoizedRdfXmlParser(RdfXmlParser), document);
    expect(stock.error).toBeUndefined();
    expect(memoized.error).toBeUndefined();
    expect(termValues(memoized.quads)).toEqual(termValues(stock.quads));
  });

  test("resolves and validates each distinct input once and shares terms", async () => {
    const counted = await parse(CountingParser, document);
    const memoized = await parse(
      memoizedRdfXmlParser(CountingParser),
      document,
    );
    expect(termValues(memoized.quads)).toEqual(termValues(counted.quads));

    const resolutions = memoized.parser.resolutions;
    expect(new Set(resolutions).size).toBe(resolutions.length);
    expect(resolutions.length).toBeLessThan(counted.parser.resolutions.length);
    const validations = memoized.parser.validations;
    expect(new Set(validations).size).toBe(validations.length);
    expect(validations.length).toBeLessThan(counted.parser.validations.length);

    const byValue = new Map();
    for (const quad of memoized.quads) {
      for (const term of [quad.subject, quad.predicate, quad.object]) {
        if (term.termType !== "NamedNode") continue;
        const first = byValue.get(term.value) ?? term;
        byValue.set(term.value, first);
        expect(term).toBe(first);
      }
    }
  });

  test("keys resolution by the active base", async () => {
    const { quads } = await parse(memoizedRdfXmlParser(RdfXmlParser), document);
    const objects = quads
      .filter((quad) => quad.predicate.value === "https://example.org/ns#knows")
      .map((quad) => quad.object.value);
    expect(objects).toContain("https://example.org/base/doc#b");
    expect(objects).toContain("https://example.org/elsewhere/#b");
  });

  test("raises the provider's error for a repeated invalid IRI", async () => {
    const invalid = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="${rdf}" xmlns:ex="https://example.org/ns#">
  <rdf:Description rdf:about="https://example.org/a">
    <ex:link rdf:resource="https://example.org/has space"/>
    <ex:link rdf:resource="https://example.org/has space"/>
  </rdf:Description>
</rdf:RDF>`;
    const stock = await parse(RdfXmlParser, invalid);
    const memoized = await parse(memoizedRdfXmlParser(RdfXmlParser), invalid);
    expect(stock.error).toBeInstanceOf(Error);
    expect(memoized.error?.message).toBe(stock.error.message);
    expect(termValues(memoized.quads)).toEqual(termValues(stock.quads));
  });

  test("keeps a provider class that lacks the IRI methods", () => {
    class Other {}
    expect(memoizedRdfXmlParser(Other)).toBe(Other);
    expect(memoizedRdfXmlParser(undefined)).toBeUndefined();
    expect(memoizedRdfXmlParser(RdfXmlParser)).toBe(
      memoizedRdfXmlParser(RdfXmlParser),
    );
    expect(
      memoizedRdfXmlParser(RdfXmlParser, { stockResolution: true }),
    ).not.toBe(memoizedRdfXmlParser(RdfXmlParser));
  });
});

describe("stock resolution fast path", () => {
  // The provider's own resolver is the oracle for every value the fast path keeps.
  const { resolve } = createRequire(
    createRequire(import.meta.url).resolve("rdfxml-streaming-parser"),
  )("relative-to-absolute-iri");
  const values = [
    "https://example.org/a/b",
    "https://example.org/a/b?q=1#f",
    "https://example.org/a/./b",
    "https://example.org/a/../b",
    "https://example.org/a/.",
    "https://example.org/a/..",
    "https://example.org/a?x=/./y",
    "https://example.org/.well-known/x",
    "https://example.org",
    "https://example.org/",
    "HTTP://EXAMPLE.ORG/A",
    "urn:example:a",
    "mailto:someone@example.org",
    "file:///a/./b",
    "file:///a/b",
    "http:relative",
    "http:/./x",
    ":empty-scheme",
    "a/b:c",
    "#a:b",
    "?q:r",
    "",
    "relative/path",
    "https://example.org/ü/ü",
  ];
  const bases = [
    "",
    "https://example.org/base/doc",
    "https://example.org/base/doc?q=1#f",
    "urn:base",
    "https://example.org",
  ];

  test("keeps only values that the stock resolver returns unchanged", () => {
    for (const value of values) {
      if (!resolvesToItself(value)) continue;
      for (const base of bases) expect(resolve(value, base)).toBe(value);
    }
    expect(values.filter(resolvesToItself)).toEqual([
      "https://example.org/a/b",
      "https://example.org/a/b?q=1#f",
      "https://example.org",
      "https://example.org/",
      "HTTP://EXAMPLE.ORG/A",
      "urn:example:a",
      "mailto:someone@example.org",
      "file:///a/b",
      "http:relative",
      ":empty-scheme",
      "https://example.org/ü/ü",
    ]);
  });

  test("emits the stock parser's quads and errors without resolving absolute values", async () => {
    const mixed = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="${rdf}" xmlns:ex="https://example.org/ns#">
  <rdf:Description rdf:about="https://example.org/a/./b">
    <ex:p rdf:resource="https://example.org/c"/>
    <ex:p rdf:resource="#d"/>
    <ex:p rdf:resource="../e"/>
    <ex:p rdf:resource="https://example.org/f/../g?x=/./y#h"/>
  </rdf:Description>
  <rdf:Description xml:base="https://example.org/elsewhere/" rdf:about="i">
    <ex:p rdf:resource="https://example.org/c"/>
  </rdf:Description>
</rdf:RDF>`;
    const stock = await parse(RdfXmlParser, mixed);
    const Fast = memoizedRdfXmlParser(RdfXmlParser, { stockResolution: true });
    const fast = await parse(Fast, mixed);
    expect(fast.error).toBeUndefined();
    expect(termValues(fast.quads)).toEqual(termValues(stock.quads));

    const invalid = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="${rdf}" xmlns:ex="https://example.org/ns#">
  <rdf:Description rdf:about="https://example.org/a">
    <ex:link rdf:resource="https://example.org/has space"/>
  </rdf:Description>
</rdf:RDF>`;
    const stockError = await parse(RdfXmlParser, invalid);
    const fastError = await parse(Fast, invalid);
    expect(fastError.error?.message).toBe(stockError.error.message);
  });
});
