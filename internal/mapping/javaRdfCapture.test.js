import { expect, jest, test } from "@jest/globals";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";

const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const fixture = (id) => traversalCases.find((item) => item.id === id);
const execution = { check() {}, cooperate() {} };

// Exercise the real syntax callbacks and graph policy. Only the private
// assembly switch changes. No caller can request a half-built interpreter.
const seam = "../behavior/javaRdfTraversal.js";
async function withCapture(check) {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const {
        OWLOntologyLoaderConfiguration: Configuration,
        StringDocumentSource,
        StreamDocumentSource,
      } = await import("../../index.js");
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      const { RdfXmlSyntaxAdapter } =
        await import("../parsing/rdfxml/rdfXmlSyntaxAdapter.js");
      const { selectJavaOntologyGraph } =
        await import("../rdfjs/graphPolicy.js");
      const { createRdfReadView } = await import("./rdfReadView.js");
      const { readSourceStatementCount } =
        await import("../rdfjs/sourceStatementCount.js");
      const { documentBlankNodeName } = await import("../rdfjs/dataModel.js");
      const turtle = createTurtleSyntaxAdapter(),
        xml = new RdfXmlSyntaxAdapter();
      async function parse({ format, text }, step, settings = java) {
        const source = step
          ? new StreamDocumentSource(function* () {
              const bytes = new TextEncoder().encode(text);
              for (let i = 0; i < bytes.length; i += step)
                yield bytes.subarray(i, i + step);
            })
          : new StringDocumentSource(text);
        const config = new Configuration(settings);
        const graph =
          format === "rdfxml"
            ? await xml.parse(source, config)
            : (await turtle.parse(source, config)).dataset;
        return { graph, config };
      }
      async function select(document, step) {
        const { graph, config } = await parse(document, step);
        const { dataset } = await selectJavaOntologyGraph(
          graph,
          config,
          execution,
        );
        const count = readSourceStatementCount(graph);
        graph.release();
        expect(readSourceStatementCount(dataset)).toBe(count);
        const read = createRdfReadView(dataset, execution, true, new Set());
        expect(read.javaEventSource).toBe("parser");
        const events = [...read.javaEvents()];
        expect(events.map((e) => e.position)).toEqual(
          Array.from({ length: count }, (_, i) => i + 1),
        );
        expect(events.map((e) => e.row)).toEqual(
          [...read.javaEvents()].map((e) => read.rowOf(e.quad)),
        );
        const allocations = [...read.javaBlankAllocations()];
        for (const { term } of allocations) {
          expect(documentBlankNodeName(term)?.generated).toBe(true);
          expect(
            events.some(
              ({ quad }) => quad.subject === term || quad.object === term,
            ),
          ).toBe(true);
        }
        return {
          events,
          allocations,
          count,
          size: dataset.size,
          metrics: dataset.javaOccurrenceMetrics(),
        };
      }
      await check({ parse, select });
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

test("Turtle last hits remain visits after selection, independently of Java list-type callbacks", async () => {
  await withCapture(async ({ select }) => {
    for (const series of ["J10", "R5"]) {
      for (const [suffix, hit] of [
        ["none", undefined],
        ["f2", 8],
        ["f10", 16],
        ["q", 0],
      ]) {
        const item = fixture(series + "-" + suffix);
        for (const step of [0, 1, 7]) {
          const { events, allocations, count, size, metrics } = await select(
            item,
            step,
          );
          expect(size).toBe(17);
          expect(count).toBe(hit === undefined ? 17 : 18);
          expect(count + item.listMarkers).toBe(hit === undefined ? 19 : 20);
          const rows = Array.from({ length: 17 }, (_, i) => i);
          if (hit !== undefined) rows.push(hit);
          expect(events.map((e) => e.row)).toEqual(rows);
          expect(metrics.repeatBytes).toBe(hit === undefined ? 0 : 8);
          expect(
            allocations.map(({ ordinal, after }) => [ordinal, after]),
          ).toEqual([
            [1, 1],
            [2, 2],
          ]);
          expect(
            events
              .slice(0, 6)
              .map(({ quad }) => quad.predicate.value.split("#").at(-1)),
          ).toEqual([
            "type",
            "first",
            "rest",
            "first",
            "rest",
            "propertyChainAxiom",
          ]);
          expect(
            events.slice(6, 17).map(({ quad }) => quad.subject.value),
          ).toEqual(Array.from({ length: 11 }, (_, i) => "urn:roles:f" + i));
        }
      }
    }
  });
});

test("RDF/XML keeps real list types and both routes retain generated and repeated owners", async () => {
  await withCapture(async ({ select }) => {
    for (const step of [0, 7]) {
      const xml = await select(fixture("E8-generated-rdfxml"), step);
      const child = [
        "type",
        "first",
        "type",
        "members",
        "first",
        "type",
        "rest",
        "rest",
      ];
      expect(
        xml.events.map(({ quad }) => quad.predicate.value.split("#").at(-1)),
      ).toEqual(["type", ...child, ...child]);
      expect(xml.allocations.map(({ after }) => after)).toEqual([
        1, 2, 5, 9, 10, 13,
      ]);
      const repeat = await select(fixture("declaration-repeat"), step);
      expect(repeat.events.map((e) => e.row)).toEqual([0, 1, 2, 2]);
      const group = await select(fixture("group-0"), step);
      expect(
        group.events
          .filter((e) => e.quad.subject.value === "urn:roles:sqt")
          .map((e) => e.quad.object.value),
      ).toEqual(["urn:roles:q", "urn:roles:t", "urn:roles:i"]);
    }
  });
});

test("strict, preserve and normative compatible readers do not allocate Java histories", async () => {
  await withCapture(async ({ parse }) => {
    for (const settings of [
      { ...java, parsingMode: "strict" },
      { ...java, parsingMode: "preserve" },
      { behaviorProfileId: "normative-v1", parsingMode: "compatible" },
    ]) {
      const { graph } = await parse(fixture("J10-f10"), 7, settings);
      expect(graph.javaOccurrenceMetrics()).toBeUndefined();
      expect(graph.usesJavaRdfHandlerOrder).toBe(false);
    }
  });
});
