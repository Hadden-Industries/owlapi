import { StringDocumentSource } from "../../../index.js";
import { rdfDataFactory } from "../../rdfjs/environment.js";
// Link the first-party parser before the test removes Node globals; the
// adapter's default loader then resolves it from the module registry.
import "../rdf/turtleFamily.js";
import { createNQuadsSyntaxAdapter } from "../rdf/n3SyntaxAdapter.js";

const descriptors = new Map(
  ["Buffer", "process", "window"].map((name) => [
    name,
    Object.getOwnPropertyDescriptor(globalThis, name),
  ]),
);

afterEach(() => {
  for (const [name, descriptor] of descriptors) {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor);
    } else {
      delete globalThis[name];
    }
  }
});

describe("N-Quads browser contract", () => {
  it("preserves named graphs through the lazily loaded parser without Node globals", async () => {
    for (const name of descriptors.keys()) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        value: name === "window" ? {} : undefined,
      });
    }

    // Browser resolution is covered by the installed Playwright fixture; this
    // focused test removes globals only after linking the implementation.
    const { dataset, prefixes } = await createNQuadsSyntaxAdapter().parse(
      new StringDocumentSource(
        '<urn:test:subject> <urn:test:label> "browser"@EN <urn:test:graph> .',
      ),
    );

    expect(prefixes).toEqual({});
    expect(
      dataset.match(
        rdfDataFactory.namedNode("urn:test:subject"),
        rdfDataFactory.namedNode("urn:test:label"),
        rdfDataFactory.literal("browser", "en"),
        rdfDataFactory.namedNode("urn:test:graph"),
      ).size,
    ).toBe(1);
  });
});
