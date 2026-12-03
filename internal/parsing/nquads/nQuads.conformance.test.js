import { readFileSync } from "node:fs";
import { expectApprovedW3cFixture } from "../../../test/conformance/w3c-rdf-fixture.mjs";

import {
  OWLOntologyLoaderConfiguration,
  StringDocumentSource,
} from "../../../index.js";
import { createNQuadsSyntaxAdapter } from "../rdf/n3SyntaxAdapter.js";

const fixture = JSON.parse(
  readFileSync(
    new URL(
      "../../../docs/conformance/generated/w3c-nquads.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

const parse = (test) =>
  createNQuadsSyntaxAdapter().parse(
    new StringDocumentSource(test.source, { documentIRI: test.baseIRI }),
    new OWLOntologyLoaderConfiguration(),
  );

describe("pinned W3C N-Quads syntax conformance", () => {
  it("pins the complete independently owned RDF 1.1 and RDF 1.2 inventory", () => {
    expectApprovedW3cFixture("nquads", fixture);
  });

  it.each(fixture.tests.filter(({ type }) => type === "POSITIVE_SYNTAX"))(
    "accepts the positive syntax case $suite/$id without losing graph terms",
    async (test) => {
      const { dataset } = await parse(test);

      expect(dataset.size).toBe(test.expectedQuadCount);
      expect([...dataset].map(({ graph }) => graph.termType).sort()).toEqual(
        test.expectedGraphTermTypes,
      );
    },
  );

  it.each(fixture.tests.filter(({ type }) => type === "NEGATIVE_SYNTAX"))(
    "rejects the negative syntax case $suite/$id",
    async (test) => {
      await expect(parse(test)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        syntax: "N-Quads",
      });
    },
  );
});
