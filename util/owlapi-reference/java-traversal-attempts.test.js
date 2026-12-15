import { expect, jest, test } from "@jest/globals";
import { OWLXMLParser } from "../../internal/parsing/owlxml/parser.js";
import { OWLFunctionalSyntaxOWLParser } from "../../internal/parsing/functional/parser.js";
import { N3SyntaxAdapter } from "../../internal/parsing/rdf/n3SyntaxAdapter.js";
import { RdfXmlSyntaxAdapter } from "../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js";
import { RdfToOwlTranslator } from "../../internal/mapping/rdfToOwlTranslator.js";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import {
  observeManager,
  traversalInventory,
} from "./java-traversal-observation.mjs";
import { traceRdfLoads, verifyReader } from "./java-traversal-trace.mjs";

const collision = traversalCases.find((fixture) => fixture.id === "collision");
const automatic = ["rdf-xml", "owl-xml", "owl-functional", "turtle"];

test("the unchanged OWL/XML descriptor cannot stand in for an executed Functional parser", async () => {
  const moduleName = "../../internal/parsing/owlxml/parser.js";
  let constructions = 0;
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLFunctionalSyntaxOWLParser: Functional } =
        await import("../../internal/parsing/functional/parser.js");
      // The registry and the manager still see the same frozen descriptor.
      // Change only what its real constructor call returns in this module graph.
      jest.unstable_mockModule(moduleName, () => ({
        OWLXMLParser: new Proxy(OWLXMLParser, {
          construct() {
            constructions++;
            return new Functional();
          },
        }),
      }));
      const { observeManager: observe, traversalInventory: inventory } =
        await import("./java-traversal-observation.mjs");
      const { owlXmlParserDescriptor } =
        await import("../../internal/parsing/owlxml/descriptor.js");
      expect(Object.isFrozen(owlXmlParserDescriptor)).toBe(true);
      const entries = inventory([collision]).filter(
        (item) => item.request.format === "auto",
      );
      expect(entries).toHaveLength(6);
      for (const entry of entries) {
        const before = constructions;
        const error = await observe(entry).catch((e) => e);
        expect(constructions - before).toBe(2);
        expect(error).toBeInstanceOf(Error);
        expect(error.message).toMatch(/Substituted parser attempt/);
        expect(error.evidence.actual.failure.code).toBe(
          "ONTOLOGY_STATE_INVALID",
        );
        expect(error.evidence.primary.candidates).toEqual(automatic);
        expect(error.evidence.primary.builtins).toEqual([
          true,
          false,
          true,
          true,
        ]);
        expect(error.evidence.primary.attempted).toEqual([
          "rdf-xml",
          "owl-functional",
          "owl-functional",
          "turtle",
        ]);
      }
    });
  } finally {
    jest.unstable_unmockModule(moduleName);
  }
});

test("the native XML adapter prepares the same dataset on both source forms", async () => {
  const xml = traversalCases.find(
    (fixture) => fixture.id === "E8-generated-rdfxml",
  );
  const entries = traversalInventory([xml]).filter(
    (entry) => entry.mode === "default",
  );
  expect(entries).toHaveLength(4);
  for (const entry of entries) {
    const { invocation } = await observeManager(entry);
    expect(invocation.attempted).toEqual(["rdf-xml"]);
    expect(invocation.candidates).toEqual(["rdf-xml"]);
    expect(invocation.preparedDataset).toBe(true);
    expect(invocation.transfer).toBe(true);
  }
});

test("declined entries and the successful retry are recorded separately", async () => {
  const [string, stream] = traversalInventory([collision]);
  for (const entry of [string, stream]) {
    const { invocation } = await observeManager(entry);
    expect(invocation.attempted).toEqual(automatic);
    expect(invocation.candidates).toEqual(automatic);
    expect(invocation.readers).toEqual(["turtle"]);
    expect(invocation.retry.attempted).toEqual(["turtle"]);
    expect(invocation.retry.candidates).toEqual(["turtle"]);
    expect(invocation.retry.preparedDataset).toBe(true);
    expect(invocation.retry.transfer).toBe(true);
    for (const delta of [
      { attempted: automatic.slice(1) },
      { candidates: automatic.slice(1) },
      { preparedDataset: false },
      { transfer: false },
    ])
      expect(() =>
        verifyReader({ ...invocation, ...delta }, "turtle", "auto"),
      ).toThrow();
  }
});

test("serial observers restore all concrete entries after interruption", async () => {
  const readers = [
    OWLXMLParser,
    OWLFunctionalSyntaxOWLParser,
    RdfXmlSyntaxAdapter,
    N3SyntaxAdapter,
  ];
  const methods = readers.map((type) => type.prototype.parse);
  const prepare = RdfToOwlTranslator.prototype.prepare;
  const reason = new Error("stop observation");
  await expect(
    traceRdfLoads(async () => {
      readers.forEach((type, index) =>
        expect(type.prototype.parse).not.toBe(methods[index]),
      );
      throw reason;
    }),
  ).rejects.toBe(reason);
  readers.forEach((type, index) =>
    expect(type.prototype.parse).toBe(methods[index]),
  );
  expect(RdfToOwlTranslator.prototype.prepare).toBe(prepare);
});
