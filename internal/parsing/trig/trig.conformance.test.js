import { readFileSync } from "node:fs";
import { expectApprovedW3cFixture } from "../../../test/conformance/w3c-rdf-fixture.mjs";

import {
  OWLOntologyLoaderConfiguration,
  StringDocumentSource,
} from "../../../index.js";
import { rdfDataFactory, rdfDatasetFactory } from "../../rdfjs/environment.js";
import { datasetsAreIsomorphic } from "../../../util/rdf-dataset-isomorphism.mjs";
import { createTriGSyntaxAdapter } from "../rdf/n3SyntaxAdapter.js";

const fixture = JSON.parse(
  readFileSync(
    new URL(
      "../../../docs/conformance/generated/w3c-trig.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

const decodeTerm = (encoded) => {
  switch (encoded[0]) {
    case "N":
      return rdfDataFactory.namedNode(encoded[1]);
    case "B":
      return rdfDataFactory.blankNode(encoded[1]);
    case "L": {
      const [, value, language, direction, datatype] = encoded;
      return rdfDataFactory.literal(
        value,
        language
          ? { direction: direction || undefined, language }
          : rdfDataFactory.namedNode(datatype),
      );
    }
    case "D":
      return rdfDataFactory.defaultGraph();
    case "Q":
      return rdfDataFactory.quad(
        decodeTerm(encoded[1]),
        decodeTerm(encoded[2]),
        decodeTerm(encoded[3]),
        decodeTerm(encoded[4]),
      );
    default:
      throw new TypeError(`Unsupported encoded RDF term: ${encoded[0]}`);
  }
};

const expectedDataset = (test) =>
  rdfDatasetFactory.dataset(
    test.expectedQuads.map((encoded) =>
      rdfDataFactory.quad(
        decodeTerm(encoded[0]),
        decodeTerm(encoded[1]),
        decodeTerm(encoded[2]),
        decodeTerm(encoded[3]),
      ),
    ),
  );

const parse = (test) =>
  createTriGSyntaxAdapter().parse(
    new StringDocumentSource(test.source, { documentIRI: test.baseIRI }),
    new OWLOntologyLoaderConfiguration(),
  );

describe("pinned W3C TriG syntax conformance", () => {
  it("pins the complete independently owned RDF 1.1 and RDF 1.2 inventory", () => {
    expectApprovedW3cFixture("trig", fixture);
  });

  it.each(
    fixture.tests.filter(
      ({ classification, type }) =>
        classification === "REQUIRED" && type === "EVALUATION",
    ),
  )("matches the expected RDF graph for $suite/$id", async (test) => {
    const { dataset: actual } = await parse(test);
    const expected = expectedDataset(test);

    expect(actual.size).toBe(expected.size);
    expect(datasetsAreIsomorphic(actual, expected)).toBe(true);
  });

  it.each(
    fixture.tests.filter(
      ({ classification, type }) =>
        classification === "REQUIRED" && type === "POSITIVE_SYNTAX",
    ),
  )("accepts the positive syntax case $suite/$id", async (test) => {
    await expect(parse(test)).resolves.toHaveProperty("dataset");
  });

  it.each(
    fixture.tests.filter(
      ({ classification, type }) =>
        classification === "REQUIRED" && type === "NEGATIVE_SYNTAX",
    ),
  )("rejects the negative syntax case $suite/$id", async (test) => {
    await expect(parse(test)).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      syntax: "TriG",
    });
  });
});
