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
      const { createTurtleSyntaxAdapter, createTriGSyntaxAdapter } =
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
        trig = createTriGSyntaxAdapter(),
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
            : (await (format === "trig" ? trig : turtle).parse(source, config))
                .dataset;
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
      async function project(graph, config) {
        const { dataset } = await selectJavaOntologyGraph(
          graph,
          config,
          execution,
        );
        graph.release();
        return createRdfReadView(dataset, execution, true, new Set());
      }
      await check({
        parse,
        select,
        project,
        Configuration,
        createTriGSyntaxAdapter,
        StringDocumentSource,
      });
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

test("unused anonymous descriptions advance allocation history without retaining terms", async () => {
  await withCapture(async ({ parse, project }) => {
    const root =
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:p="urn:roles:">';
    const empty = "<rdf:Description/>".repeat(8192);
    for (const used of [0, 1]) {
      const text =
        root +
        empty +
        (used ? '<rdf:Description p:name="one"/>' + empty : "") +
        "</rdf:RDF>";
      const { graph, config } = await parse({ text, format: "rdfxml" }, 0, {
        ...java,
        maxQuads: used,
        maxBlankNodes: used,
      });
      expect(graph.size).toBe(used);
      const read = await project(graph, config);
      const retained = [...read.javaBlankAllocations()];
      expect(retained.length).toBe(used);
      if (used) {
        expect(retained[0]).toMatchObject({ after: 0, ordinal: 8193 });
        expect(retained[0].term).toBe([...read.javaEvents()][0].quad.subject);
      }
      expect([...read.javaAllocationRuns()]).toEqual(
        used
          ? [
              { after: 0, count: 8193 },
              { after: 1, count: 8192 },
            ]
          : [{ after: 0, count: 8192 }],
      );
    }
  });
});

test("a demoted generated TriG graph name retains its allocation", async () => {
  await withCapture(
    async ({
      createTriGSyntaxAdapter,
      Configuration,
      project,
      StringDocumentSource,
    }) => {
      for (const policy of ["merge", "requireSingleGraph"]) {
        const config = new Configuration({
          ...java,
          rdfDatasetGraphPolicy: policy,
        });
        const { dataset } = await createTriGSyntaxAdapter().parse(
          new StringDocumentSource("GRAPH [] { <urn:s> <urn:p> <urn:o> }"),
          config,
        );
        const graphName = [...dataset][0].graph;
        const selected = await project(dataset, config);
        expect([...selected.javaBlankAllocations()]).toEqual([
          { after: 0, ordinal: 1, term: graphName },
        ]);
        expect([...selected.javaEvents()][0].quad.graph.termType).toBe(
          "DefaultGraph",
        );
      }
    },
  );
});

test("a selected generated graph keeps only its own creation but retains original offsets", async () => {
  await withCapture(
    async ({
      createTriGSyntaxAdapter,
      Configuration,
      project,
      StringDocumentSource,
    }) => {
      const { dataset } = await createTriGSyntaxAdapter().parse(
        new StringDocumentSource(
          "GRAPH [] { <urn:s> <urn:p> <urn:o> } GRAPH [] { <urn:a> <urn:p> <urn:o> }",
        ),
        new Configuration(java),
      );
      const selectedGraph = [...dataset.javaEvents()][1].quad.graph;
      const config = new Configuration({
        ...java,
        rdfDatasetGraphPolicy: "selectGraph",
        selectedGraph,
      });
      const selected = await project(dataset, config);
      expect([...selected.javaBlankAllocations()]).toEqual([
        { after: 1, ordinal: 2, term: selectedGraph },
      ]);
      expect([...selected.javaAllocationRuns()]).toEqual([
        { after: 0, count: 1 },
        { after: 1, count: 1 },
      ]);
      expect([...selected.javaEvents()].map((e) => e.position)).toEqual([2]);
    },
  );
});

test("generated blanks inside admitted triple terms survive projection in creation order", async () => {
  await withCapture(async ({ parse, project, Configuration }) => {
    for (const step of [0, 1, 7]) {
      for (const nested of [false, true]) {
        const body = nested
          ? "<<( [] <urn:q> <<( [] <urn:r> [] )>> )>>"
          : "<<( [] <urn:q> [] )>>";
        const statement = "<urn:s> <urn:p> " + body + " .";
        for (const format of ["turtle", "trig"]) {
          const named = format === "trig";
          const text = named
            ? "GRAPH <urn:excluded> { <urn:s> <urn:p> <<( [] <urn:q> [] )>> . } GRAPH <urn:g> { " +
              statement +
              " }"
            : statement;
          const { graph, config } = await parse({ text, format }, step);
          const events = [...graph.javaEvents()];
          const term = events.at(-1).quad.object;
          const members = nested
            ? [term.subject, term.object.subject, term.object.object]
            : [term.subject, term.object];
          const expected = members.map((term, i) => ({
            term,
            ordinal: i + (named ? 3 : 1),
            after: named ? 1 : 0,
          }));
          const merged = await graph.projectJava(undefined, execution);
          const selected = await project(
            graph,
            named
              ? new Configuration({
                  ...java,
                  rdfDatasetGraphPolicy: "selectGraph",
                  selectedGraph: events.at(-1).quad.graph,
                })
              : config,
          );
          expect([...selected.javaBlankAllocations()]).toEqual(expected);
          expect(
            [...merged.javaBlankAllocations()].slice(named ? 2 : 0),
          ).toEqual(expected);
          expect([...merged.javaBlankAllocations()]).toHaveLength(
            expected.length + (named ? 2 : 0),
          );
          expect([...selected.javaEvents()].map((e) => e.position)).toEqual([
            named ? 2 : 1,
          ]);
        }
      }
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
