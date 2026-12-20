import {
  AmbiguousRdfDatasetError,
  GraphSelectionError,
} from "../../io/errors.js";
import { rdfDataFactory, rdfDatasetFactory } from "./environment.js";
import { isCompactRdfGraph } from "./compactRdfGraph.js";
import { BlankNode, DataFactory } from "./dataModel.js";
import { termToId } from "./datasetCore.js";
import {
  readSourceStatementCount,
  recordSourceStatementCount,
} from "./sourceStatementCount.js";
import { RDF_GRAPH_TERM_TYPES } from "./termPolicy.js";
const GRAPH_TERM_TYPES = new Set(RDF_GRAPH_TERM_TYPES);
const foreignEvents = new WeakMap();

// An empty label from another provider is already an identity. Keep the
// factory's recursive copying and blank provenance, but bypass allocation
// of a fresh label and share the native default graph used by read views.
class ProjectionFactory extends DataFactory {
  blankNode(value) {
    return new BlankNode(value);
  }
  defaultGraph() {
    return rdfDataFactory.defaultGraph();
  }
}
const snapshot = new ProjectionFactory();

const termKey = (term) => {
  if (!term || !GRAPH_TERM_TYPES.has(term.termType)) {
    throw new TypeError("RDF graph values must be RDF/JS graph-name terms");
  }
  return `${term.termType}:${term.value}`;
};

const requireDataset = (dataset) => {
  if (isCompactRdfGraph(dataset)) return;
  if (
    !dataset ||
    typeof dataset[Symbol.iterator] !== "function" ||
    !["add", "delete", "has", "match"].every(
      (method) => typeof dataset[method] === "function",
    ) ||
    !Number.isSafeInteger(dataset.size) ||
    dataset.size < 0
  ) {
    throw new TypeError("dataset must implement RDF/JS DatasetCore");
  }
};

const emptyCounts = () => ({
  defaultQuadCount: 0,
  namedGraphs: new Map(),
  namedQuadCount: 0,
});

function countGraph(counts, graph, copy = false) {
  if (graph.termType === "DefaultGraph") {
    counts.defaultQuadCount++;
    return;
  }
  const key = termKey(graph);
  if (!counts.namedGraphs.has(key))
    counts.namedGraphs.set(key, {
      term: copy ? snapshot.fromTerm(graph) : graph,
    });
  counts.namedQuadCount++;
}

const demote = ({ subject, predicate, object }) =>
  rdfDataFactory.quad(subject, predicate, object);

const diagnostic = (code, message, details = {}) =>
  Object.freeze({ code, message, severity: "warning", ...details });

const result = ({ dataset, diagnostics = [], merged = false, selectedGraph }) =>
  Object.freeze({
    dataset,
    diagnostics: Object.freeze(diagnostics),
    merged,
    selectedGraph,
  });

function requireSelection(dataset, configuration) {
  requireDataset(dataset);
  if (
    !configuration ||
    typeof configuration.rdfDatasetGraphPolicy !== "string"
  ) {
    throw new TypeError("configuration must define rdfDatasetGraphPolicy");
  }
}

function selection(
  configuration,
  { defaultQuadCount, namedGraphs, namedQuadCount },
) {
  const defaultGraph = rdfDataFactory.defaultGraph();
  switch (configuration.rdfDatasetGraphPolicy) {
    case "requireSingleGraph": {
      if (defaultQuadCount > 0 && namedGraphs.size > 0) {
        throw new AmbiguousRdfDatasetError(
          "The RDF dataset has both default-graph and named-graph content",
          { graphCount: namedGraphs.size + 1 },
        );
      }
      if (namedGraphs.size > 1) {
        throw new AmbiguousRdfDatasetError(
          "The RDF dataset has more than one non-empty named graph",
          { graphCount: namedGraphs.size },
        );
      }
      const selectedGraph =
        namedGraphs.size === 1
          ? namedGraphs.values().next().value.term
          : defaultGraph;
      return { selectedGraph };
    }
    case "defaultGraphOnly": {
      const diagnostics = [];
      if (namedGraphs.size > 0) {
        diagnostics.push(
          diagnostic(
            "RDF_NAMED_GRAPHS_IGNORED",
            "Named-graph content was ignored by the defaultGraphOnly policy",
            {
              ignoredGraphCount: namedGraphs.size,
              ignoredQuadCount: namedQuadCount,
            },
          ),
        );
      }
      return { diagnostics, selectedGraph: defaultGraph };
    }
    case "selectGraph": {
      const selectedGraph = configuration.selectedGraph;
      const selectedKey = termKey(selectedGraph);
      const graphExists =
        selectedGraph.termType === "DefaultGraph" ||
        namedGraphs.has(selectedKey);
      if (!graphExists) {
        throw new GraphSelectionError(
          "The requested graph does not exist in the RDF dataset",
          { selectedGraph },
        );
      }
      return { selectedGraph };
    }
    case "merge":
      return {
        diagnostics: [
          diagnostic(
            "RDF_DATASET_GRAPHS_MERGED",
            "RDF graph membership was removed by the merge policy",
            {
              sourceGraphCount:
                namedGraphs.size + (defaultQuadCount > 0 ? 1 : 0),
            },
          ),
        ],
        merged: true,
        selectedGraph: defaultGraph,
      };
    default:
      throw new RangeError(
        `Unknown rdfDatasetGraphPolicy: ${configuration.rdfDatasetGraphPolicy}`,
      );
  }
}

function compactSelection(
  dataset,
  configuration,
  counts = dataset.graphCounts(),
) {
  return selection(configuration, {
    ...counts,
    namedQuadCount: dataset.size - counts.defaultQuadCount,
  });
}

const target = (choice) => (choice.merged ? undefined : choice.selectedGraph);

export function selectOntologyGraph(dataset, configuration) {
  requireSelection(dataset, configuration);
  if (isCompactRdfGraph(dataset)) {
    const choice = compactSelection(dataset, configuration);
    return result({ ...choice, dataset: dataset.project(target(choice)) });
  }
  const counts = emptyCounts();
  for (const quad of dataset) countGraph(counts, quad.graph);
  const choice = selection(configuration, counts);
  const projected = rdfDatasetFactory.dataset();
  const quads = choice.merged
    ? dataset
    : dataset.match(null, null, null, choice.selectedGraph);
  for (const quad of quads) projected.add(demote(quad));
  return result({ ...choice, dataset: projected });
}

/** Return the selected events in original iteration order, with gaps for
 * excluded graphs. Neither ordinary projections nor caller datasets acquire
 * a synthetic occurrence history. */
export function readForeignJavaEvents(projectedDataset) {
  return foreignEvents.get(projectedDataset)?.values();
}

/** Preserve a foreign dataset's iteration evidence separately from its
 * match order. A merge can have more admitted events than distinct triples.
 */
export async function selectJavaOntologyGraph(
  dataset,
  configuration,
  execution,
) {
  requireSelection(dataset, configuration);
  execution.check();
  if (isCompactRdfGraph(dataset)) {
    const choice = compactSelection(
      dataset,
      configuration,
      await dataset.graphCountsJava(execution),
    );
    const projected = await dataset.projectJava(target(choice), execution);
    try {
      execution.check();
      return result({ ...choice, dataset: projected });
    } catch (error) {
      // Until return the selection owns its view. Other projections and
      // the parser's source retain their own references to the rows.
      if (projected !== dataset) projected.release();
      throw error;
    }
  }

  const policy = configuration.rdfDatasetGraphPolicy;
  const filter =
    policy === "selectGraph"
      ? termKey(configuration.selectedGraph)
      : policy === "defaultGraphOnly"
        ? termKey(rdfDataFactory.defaultGraph())
        : undefined;
  const counts = emptyCounts(),
    events = [],
    snapshots = new Map();
  const projected = rdfDatasetFactory.dataset();
  let position = 0;
  // Capture during the original count pass. A second iteration is not
  // guaranteed to repeat the order. The temporary dictionary shares one
  // detached triple across graph names, events and the matched projection.
  for (const quad of dataset) {
    position++;
    const graph = quad.graph;
    countGraph(counts, graph, true);
    if (filter === undefined || filter === termKey(graph)) {
      const triple = demote(quad);
      const key = termToId(triple);
      let copy = snapshots.get(key);
      if (!copy) {
        copy = snapshot.fromQuad(triple);
        snapshots.set(key, copy);
      }
      events.push(Object.freeze({ position, quad: copy }));
      if (policy === "merge") projected.add(copy);
    }
    const pause = execution.cooperate();
    if (pause) {
      await pause;
      execution.check();
    }
  }
  execution.check();
  const choice = selection(configuration, counts);
  if (!choice.merged) {
    // Enumerating the selected graph through its provider is observable
    // through ordinary queries, independently of the Java cursor above.
    for (const quad of dataset.match(null, null, null, choice.selectedGraph)) {
      const triple = demote(quad);
      projected.add(
        snapshots.get(termToId(triple)) ?? snapshot.fromQuad(triple),
      );
      const pause = execution.cooperate();
      if (pause) {
        await pause;
        execution.check();
      }
    }
    execution.check();
  }
  const count = readSourceStatementCount(dataset);
  if (count !== undefined) recordSourceStatementCount(projected, count);
  foreignEvents.set(projected, events);
  return result({
    ...choice,
    selectedGraph: snapshot.fromTerm(choice.selectedGraph),
    dataset: projected,
  });
}
