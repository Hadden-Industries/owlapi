import dataFactory from "@rdfjs/data-model";
import datasetFactory from "@rdfjs/dataset";
import { BlankNode as N3BlankNode } from "n3";

import {
  AmbiguousRdfDatasetError,
  GraphSelectionError,
  OWLOntologyLoaderConfiguration,
} from "../../index.js";
import {
  readForeignJavaEvents,
  selectJavaOntologyGraph,
  selectOntologyGraph,
} from "./graphPolicy.js";
import { CompactRdfGraph } from "./compactRdfGraph.js";
import {
  documentBlankNodeName,
  withDocumentBlankNodeName,
} from "./dataModel.js";
import { createRdfReadView } from "../mapping/rdfReadView.js";
import {
  readSourceStatementCount,
  recordSourceStatementCount,
} from "./sourceStatementCount.js";

const ex = (localName) =>
  dataFactory.namedNode(`https://example.com/${localName}`);
const quad = (localName, graph = dataFactory.defaultGraph()) =>
  dataFactory.quad(ex(`${localName}-s`), ex("p"), ex(`${localName}-o`), graph);

const execution = { check() {}, cooperate() {} };
const labels = (rows) => Array.from(rows, (q) => q.subject.value);

// Supply an iteration order independent of the provider's matched index.
function foreign(rows) {
  const index = datasetFactory.dataset(rows);
  return {
    size: index.size,
    add: index.add.bind(index),
    delete: index.delete.bind(index),
    has: index.has.bind(index),
    match(...args) {
      return datasetFactory.dataset([...index.match(...args)].reverse());
    },
    [Symbol.iterator]: () => rows[Symbol.iterator](),
    release() {
      throw new Error("borrowed dataset");
    },
  };
}

test.each(["selectGraph", "merge"])(
  "Java %s preserves source positions independently of membership and query order",
  async (policy) => {
    const left = ex("left"),
      right = ex("right");
    const rows = [
      quad("b", right),
      quad("a", left),
      quad("c", right),
      quad("a", right),
      quad("b", left),
    ];
    const dataset = foreign(rows);
    const config = { rdfDatasetGraphPolicy: policy, selectedGraph: right };
    const ordinary = selectOntologyGraph(dataset, config);
    const java = await selectJavaOntologyGraph(dataset, config, execution);
    expect(java.dataset.size).toBe(3);
    expect(java.diagnostics).toEqual(ordinary.diagnostics);
    expect(labels(java.dataset)).toEqual(labels(ordinary.dataset));
    expect(labels(java.dataset.match())).toEqual(
      labels(ordinary.dataset.match()),
    );
    const read = createRdfReadView(java.dataset, execution, true, new Set());
    const observed = [...read.javaEvents()];
    const positions = policy === "merge" ? [1, 2, 3, 4, 5] : [1, 3, 4];
    expect(observed.map((x) => x.position)).toEqual(positions);
    expect(labels(observed.map((x) => x.quad))).toEqual(
      labels(positions.map((i) => rows[i - 1])),
    );
    expect(
      observed.every((x) => x.quad.graph.termType === "DefaultGraph"),
    ).toBe(true);
    expect([...readForeignJavaEvents(java.dataset)]).toEqual(observed);
    if (policy === "selectGraph")
      expect(labels(java.dataset)).not.toEqual(
        labels(observed.map((x) => x.quad)),
      );
    expect(readSourceStatementCount(java.dataset)).toBeUndefined();
    expect(readForeignJavaEvents(dataset)).toBeUndefined();
    expect(readForeignJavaEvents(ordinary.dataset)).toBeUndefined();
  },
);

test.each(["requireSingleGraph", "selectGraph", "merge"])(
  "Java %s detaches empty blank labels without allocating new identities",
  async (policy) => {
    const empty = withDocumentBlankNodeName(
      new N3BlankNode(""),
      "local",
      false,
      "local",
    );
    const other = withDocumentBlankNodeName(new N3BlankNode("b1"), "01", true);
    const predicate = ex("p");
    const source = datasetFactory.dataset([
      dataFactory.quad(empty, predicate, empty, empty),
      dataFactory.quad(empty, predicate, other, empty),
    ]);
    if (policy === "merge") {
      source.add(
        dataFactory.quad(
          new N3BlankNode(""),
          predicate,
          new N3BlankNode(""),
          ex("also"),
        ),
      );
    }
    const config = { rdfDatasetGraphPolicy: policy, selectedGraph: empty };
    const ordinary = selectOntologyGraph(source, config);
    expect(ordinary.dataset.size).toBe(2);
    const selected = await selectJavaOntologyGraph(source, config, execution);
    expect(selected.dataset.size).toBe(2);
    const [loop] = selected.dataset.match(empty, predicate, empty);
    expect(loop?.subject.value).toBe("");
    expect(loop.subject.equals(loop.object)).toBe(true);
    expect(loop.subject).not.toBe(empty);
    expect(loop.object).not.toBe(empty);
    expect(documentBlankNodeName(loop.subject)).toEqual(
      documentBlankNodeName(empty),
    );
    expect(documentBlankNodeName(loop.object)).toEqual(
      documentBlankNodeName(empty),
    );
    const [edge] = selected.dataset.match(empty, predicate, other);
    expect(edge.subject.equals(edge.object)).toBe(false);
    expect(documentBlankNodeName(edge.object)).toEqual(
      documentBlankNodeName(other),
    );
    if (policy !== "merge") {
      expect(selected.selectedGraph.equals(empty)).toBe(true);
      expect(selected.selectedGraph).not.toBe(empty);
      expect(documentBlankNodeName(selected.selectedGraph)).toEqual(
        documentBlankNodeName(empty),
      );
    }
    const events = [...readForeignJavaEvents(selected.dataset)];
    expect(events).toHaveLength(source.size);
    expect(
      events.filter(({ quad: q }) => q.subject.equals(q.object)),
    ).toHaveLength(policy === "merge" ? 2 : 1);
  },
);

test("the projection owns its foreign terms even when a provider reuses a record", async () => {
  const graph = ex("source");
  const rows = ["first", "second"].map((value) =>
    dataFactory.quad(
      dataFactory.blankNode("b"),
      ex("p"),
      dataFactory.literal(value, "fr"),
      graph,
    ),
  );
  const source = foreign(rows);
  const reusable = {};
  source[Symbol.iterator] = function* () {
    for (const q of rows) yield Object.assign(reusable, q);
  };
  recordSourceStatementCount(source, 7);
  const result = await selectJavaOntologyGraph(
    source,
    { rdfDatasetGraphPolicy: "requireSingleGraph" },
    execution,
  );
  rows[0].subject.value = "changed";
  rows[0].object.value = "changed";
  graph.value = "changed";
  expect(result.selectedGraph.equals(ex("source"))).toBe(true);
  expect(readSourceStatementCount(result.dataset)).toBe(7);
  expect(result.dataset.size).toBe(2);
  const events = [...readForeignJavaEvents(result.dataset)];
  expect(events.map((e) => e.quad.object.value)).toEqual(["first", "second"]);
  expect(events[0].quad.subject.value).toBe("b");
  expect(events[0].quad.object.language).toBe("fr");
  expect([...result.dataset].map((q) => q.object.value).sort()).toEqual([
    "first",
    "second",
  ]);
});

test("foreign default-only selection skips named graphs without reading excluded operands", async () => {
  const rows = [
    quad("first", ex("one")),
    quad("second", ex("two")),
    quad("third"),
  ];
  const source = foreign(rows);
  const config = { rdfDatasetGraphPolicy: "defaultGraphOnly" };
  const baseline = selectOntologyGraph(source, config);
  source[Symbol.iterator] = function* () {
    for (const q of rows)
      yield q.graph.termType === "DefaultGraph"
        ? q
        : {
            graph: q.graph,
            get subject() {
              throw new Error("excluded row accessed");
            },
          };
  };
  const selected = await selectJavaOntologyGraph(source, config, execution);
  expect(selected.diagnostics).toEqual(baseline.diagnostics);
  expect(
    [...readForeignJavaEvents(selected.dataset)].map((x) => x.position),
  ).toEqual([3]);
});

test("a due cancellation interrupts an excluded prefix and closes the borrowed iterator", async () => {
  const reason = new Error("stop projection");
  const rows = Array.from({ length: 2048 }, (_, i) =>
    quad(String(i), ex("skip")),
  );
  const source = foreign([...rows, quad("last")]);
  let observed = 0,
    stopped = false,
    closed = false;
  source[Symbol.iterator] = function* () {
    try {
      for (const row of rows) {
        observed++;
        yield row;
      }
      yield quad("last");
    } finally {
      closed = true;
    }
  };
  const controller = {
    check() {
      if (stopped) throw reason;
    },
    cooperate() {
      if (observed === 512)
        return Promise.resolve().then(() => {
          stopped = true;
        });
    },
  };
  await expect(
    selectJavaOntologyGraph(
      source,
      { rdfDatasetGraphPolicy: "defaultGraphOnly" },
      controller,
    ),
  ).rejects.toBe(reason);
  expect(observed).toBe(512);
  expect(closed).toBe(true);
  expect(readForeignJavaEvents(source)).toBeUndefined();
});

test("foreign Java selection preserves ambiguity and missing graph errors", async () => {
  const source = foreign([quad("first"), quad("second", ex("named"))]);
  for (const config of [
    { rdfDatasetGraphPolicy: "requireSingleGraph" },
    { rdfDatasetGraphPolicy: "selectGraph", selectedGraph: ex("missing") },
  ]) {
    let expected;
    try {
      selectOntologyGraph(source, config);
    } catch (error) {
      expected = error;
    }
    await expect(
      selectJavaOntologyGraph(source, config, execution),
    ).rejects.toMatchObject({ ...expected, message: expected.message });
  }
});

test.each(["merge", "selectGraph"])(
  "compact %s retains its own cursor after source release",
  async (policy) => {
    const graph = new CompactRdfGraph({ captureJavaOccurrences: true });
    const chosen = ex("chosen");
    for (const q of [
      quad("a", ex("other")),
      quad("b", chosen),
      quad("a", chosen),
      quad("b", chosen),
    ])
      graph.add(q);
    graph.seal();
    const result = await selectJavaOntologyGraph(
      graph,
      { rdfDatasetGraphPolicy: policy, selectedGraph: chosen },
      execution,
    );
    graph.release();
    const events = [...result.dataset.javaEvents()];
    expect(events.map((x) => x.position)).toEqual(
      policy === "merge" ? [1, 2, 3, 4] : [2, 3, 4],
    );
    expect(events.map((x) => x.row)).toEqual(
      policy === "merge" ? [0, 1, 0, 1] : [0, 1, 0],
    );
    expect(readForeignJavaEvents(result.dataset)).toBeUndefined();
  },
);

describe("selectOntologyGraph", () => {
  it("requires the complete RDF/JS DatasetCore boundary", () => {
    const partialDataset = {
      *[Symbol.iterator]() {},
      match() {
        return this;
      },
      size: 0,
    };

    expect(() =>
      selectOntologyGraph(
        partialDataset,
        OWLOntologyLoaderConfiguration.defaults(),
      ),
    ).toThrow(/DatasetCore/);
  });

  it("accepts the only non-empty graph and projects it to an RDF graph", () => {
    const graphName = ex("graph");
    const input = datasetFactory.dataset([quad("one", graphName)]);

    const result = selectOntologyGraph(
      input,
      OWLOntologyLoaderConfiguration.defaults(),
    );

    expect(result.dataset.size).toBe(1);
    expect([...result.dataset][0].graph.termType).toBe("DefaultGraph");
    expect(result.selectedGraph.equals(graphName)).toBe(true);
    expect(input.match(null, null, null, graphName).size).toBe(1);
  });

  it("rejects a dataset with more than one non-empty graph by default", () => {
    const input = datasetFactory.dataset([
      quad("default"),
      quad("named", ex("graph")),
    ]);

    expect(() =>
      selectOntologyGraph(input, OWLOntologyLoaderConfiguration.defaults()),
    ).toThrow(AmbiguousRdfDatasetError);
  });

  it("records loss when only the default graph is requested", () => {
    const input = datasetFactory.dataset([
      quad("default"),
      quad("named", ex("graph")),
    ]);
    const configuration =
      OWLOntologyLoaderConfiguration.defaults().withRdfDatasetGraphPolicy(
        "defaultGraphOnly",
      );

    const result = selectOntologyGraph(input, configuration);

    expect(result.dataset.size).toBe(1);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: "RDF_NAMED_GRAPHS_IGNORED" }),
    ]);
  });

  it("selects an explicitly named graph and rejects a missing one", () => {
    const selectedGraph = ex("selected");
    const input = datasetFactory.dataset([
      quad("selected", selectedGraph),
      quad("other", ex("other")),
    ]);
    const configuration =
      OWLOntologyLoaderConfiguration.defaults().withRdfDatasetGraphPolicy(
        "selectGraph",
        selectedGraph,
      );

    expect(selectOntologyGraph(input, configuration).dataset.size).toBe(1);

    const missingConfiguration = configuration.withRdfDatasetGraphPolicy(
      "selectGraph",
      ex("missing"),
    );
    expect(() => selectOntologyGraph(input, missingConfiguration)).toThrow(
      GraphSelectionError,
    );
  });

  it("rejects RDF terms that cannot identify dataset graphs", () => {
    const input = datasetFactory.dataset([quad("default")]);
    const configuration =
      OWLOntologyLoaderConfiguration.defaults().withRdfDatasetGraphPolicy(
        "selectGraph",
        dataFactory.literal("not-a-graph-name"),
      );

    expect(() => selectOntologyGraph(input, configuration)).toThrow(TypeError);
  });

  it("merges graphs without changing blank-node identity and deduplicates triples", () => {
    const blankNode = dataFactory.blankNode("shared");
    const predicate = ex("p");
    const object = ex("o");
    const input = datasetFactory.dataset([
      dataFactory.quad(blankNode, predicate, object),
      dataFactory.quad(blankNode, predicate, object, ex("graph")),
    ]);
    const configuration =
      OWLOntologyLoaderConfiguration.defaults().withRdfDatasetGraphPolicy(
        "merge",
      );

    const result = selectOntologyGraph(input, configuration);

    expect(result.dataset.size).toBe(1);
    expect([...result.dataset][0].subject.equals(blankNode)).toBe(true);
    expect(result.merged).toBe(true);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: "RDF_DATASET_GRAPHS_MERGED" }),
    ]);
  });
});
