import { rdfDataFactory, rdfDatasetFactory } from "../rdfjs/environment.js";
import { isCompactRdfGraph } from "../rdfjs/compactRdfGraph.js";
import { readForeignJavaEvents } from "../rdfjs/graphPolicy.js";
import { RDF_VOCABULARY } from "../rdfjs/vocabulary.js";

const empty = Object.freeze([]);

function* mergePositions(groups) {
  const heap = groups.map((positions) => ({ positions, index: 0 }));
  const value = (cursor) => cursor.positions[cursor.index];
  const siftDown = (start) => {
    let parent = start;
    for (
      let child = parent * 2 + 1;
      child < heap.length;
      child = parent * 2 + 1
    ) {
      if (
        child + 1 < heap.length &&
        value(heap[child + 1]) < value(heap[child])
      )
        child++;
      if (value(heap[parent]) <= value(heap[child])) return;
      const current = heap[parent];
      heap[parent] = heap[child];
      heap[child] = current;
      parent = child;
    }
  };
  for (let index = Math.floor(heap.length / 2) - 1; index >= 0; index--)
    siftDown(index);
  let previous = -1;
  while (heap.length) {
    const cursor = heap[0];
    const position = value(cursor);
    if (position !== previous) {
      yield position;
      previous = position;
    }
    if (++cursor.index === cursor.positions.length) {
      const last = heap.pop();
      if (!heap.length) return;
      heap[0] = last;
    }
    siftDown(0);
  }
}

// Positions retain the provider's traversal order and can be replayed without
// materializing statements. Only type objects used by reconstruction need a
// second entry, keyed by named type IRI.
function createDispatchIndex(indexedTypeValues) {
  const byPredicate = new Map(),
    byTypeValue = new Map();
  const append = (index, key, position) => {
    let positions = index.get(key);
    if (!positions) index.set(key, (positions = []));
    positions.push(position);
  };
  return {
    add(position, predicate, typeValue) {
      append(byPredicate, predicate, position);
      if (indexedTypeValues.has(typeValue))
        append(byTypeValue, typeValue, position);
    },
    positions(predicates, typeValues, predicateFilter) {
      const groups = new Set();
      let allTypes = false;
      for (const predicate of predicates) {
        allTypes ||= predicate === RDF_VOCABULARY.type;
        const positions = byPredicate.get(predicate);
        if (positions) groups.add(positions);
      }
      if (predicateFilter) {
        for (const [predicate, positions] of byPredicate)
          if (predicateFilter(predicate)) {
            groups.add(positions);
            allTypes ||= predicate === RDF_VOCABULARY.type;
          }
      }
      if (!allTypes) {
        for (const value of typeValues) {
          const positions = byTypeValue.get(value);
          if (positions) groups.add(positions);
        }
      }
      if (groups.size < 2) return groups.values().next().value ?? empty;
      return mergePositions([...groups]);
    },
  };
}

/**
 * Replay old cooperation points even when a filtered pass skips statements.
 * The marker is distinct from a statement, and no skipped row is decoded.
 */
function* selectedQuads(positions, statementAt, size, interval, checkBefore) {
  let checkpoint = interval ? interval - 1 : Infinity;
  for (const position of positions) {
    while (checkpoint < position || (checkBefore && checkpoint === position)) {
      yield undefined;
      checkpoint += interval;
    }
    yield statementAt(position);
  }
  while (checkpoint < size) {
    yield undefined;
    checkpoint += interval;
  }
}

// Reconstruction often needs only cardinality or the first matching row.
// Keep identifiers until a caller actually requests an RDF statement.
class OutgoingRows {
  #dataset;
  #rows;

  constructor(dataset, rows) {
    this.#dataset = dataset;
    this.#rows = rows;
  }

  get length() {
    return this.#rows.length;
  }

  get 0() {
    return this.#dataset.statementAt(this.#rows[0]);
  }

  *[Symbol.iterator]() {
    for (const row of this.#rows) yield this.#dataset.statementAt(row);
  }

  filter(predicate) {
    const result = [];
    let index = 0;
    for (const statement of this) {
      if (predicate(statement, index++)) result.push(statement);
    }
    return result;
  }

  map(project) {
    return Array.from(this, project);
  }

  some(predicate) {
    let index = 0;
    for (const statement of this) {
      if (predicate(statement, index++)) return true;
    }
    return false;
  }

  every(predicate) {
    let index = 0;
    for (const statement of this) {
      if (!predicate(statement, index++)) return false;
    }
    return true;
  }
}
const nativeDatasetPrototype = Object.getPrototypeOf(
  rdfDatasetFactory.dataset(),
);
const NativeDataset = nativeDatasetPrototype.constructor;
const nativeMatch = nativeDatasetPrototype.match;
const nativeReadMethods = [
  "match",
  "_match",
  "_getGraphs",
  "_findInIndex",
  "_getQuad",
  "_toId",
  "_createDataset",
  "_addToIndex",
  "_setQuad",
  "constructor",
  Symbol.iterator,
].map((name) => [
  name,
  Object.getOwnPropertyDescriptor(nativeDatasetPrototype, name)?.value,
]);
const nativeAdd = Object.getOwnPropertyDescriptor(
  nativeDatasetPrototype,
  "add",
)?.value;
const quadFields = Object.freeze(["subject", "predicate", "object", "graph"]);
const nativeArrayIterator = Array.prototype[Symbol.iterator];
const nativeDefaultGraph = rdfDataFactory.defaultGraph();
const nativeDefaultGraphPrototype = Object.getPrototypeOf(nativeDefaultGraph);
const providerIdentifierPrefix = /^(?:_:|\?|"|<<|$)/u;
const nativeNamedNodePrototype = Object.getPrototypeOf(
  rdfDataFactory.namedNode("urn:owlapi:subject-layout"),
);
const nativeSubjectPrototypes = new Set([
  nativeNamedNodePrototype,
  Object.getPrototypeOf(rdfDataFactory.blankNode("owlapi-subject-layout")),
]);
const nativeSubjectValue = (term, prototype = Object.getPrototypeOf(term)) => {
  if (
    !nativeSubjectPrototypes.has(prototype) ||
    "id" in term ||
    Object.hasOwn(term, "termType")
  )
    return undefined;
  const value = Object.getOwnPropertyDescriptor(term, "value");
  return value && Object.hasOwn(value, "value") ? value.value : undefined;
};
const nativeNamedValue = (term) => {
  if (
    Object.getPrototypeOf(term) !== nativeNamedNodePrototype ||
    "id" in term ||
    Object.hasOwn(term, "termType")
  )
    return undefined;
  const value = Object.getOwnPropertyDescriptor(term, "value");
  return value && Object.hasOwn(value, "value") ? value.value : undefined;
};

// A whole-graph match replays the provider's insertion order into a new
// dataset. Keep its native term ranks and SPO order without rebuilding the
// three query indexes for a result that will only be iterated.
const replayDefaultGraphOrder = (quads) => {
  const ranker = new NativeDataset();
  const ranks = new Uint32Array(quads.length * 3);
  const order = new Uint32Array(quads.length);
  let offset = 0;
  ranker._addToIndex = () => {};
  ranker._setQuad = (subject, predicate, object) => {
    ranks[offset++] = subject;
    ranks[offset++] = predicate;
    ranks[offset++] = object;
  };
  for (let index = 0; index < quads.length; index += 1) {
    nativeAdd.call(ranker, quads[index]);
    order[index] = index;
  }
  const compareRanks = (left, right) => {
    const a = left * 3;
    const b = right * 3;
    return (
      ranks[a] - ranks[b] ||
      ranks[a + 1] - ranks[b + 1] ||
      ranks[a + 2] - ranks[b + 2]
    );
  };
  order.sort((left, right) => compareRanks(left, right) || left - right);
  const ordered = [];
  for (let index = 0; index < order.length; index += 1) {
    const current = order[index];
    if (index + 1 === order.length || compareRanks(current, order[index + 1])) {
      ordered.push(quads[current]);
    }
  }
  return ordered;
};

/**
 * One prepared document's read-only queries, shared by its reconstruction passes.
 * DatasetCore iteration and matched-dataset iteration can differ. Preserve both
 * native orders: recovery and local handles must not change as a side effect of
 * removing repeat materialization. The selected dataset is privately owned and
 * no longer mutated. Every retained quad reference is bounded by its maxQuads.
 */
export function createRdfReadView(
  dataset,
  execution,
  nativeProjection = false,
  indexedTypeValues,
) {
  // Per-row checks use the controller's strided check when it has one, which
  // observes cancellation on every row and reads the clock once per stride.
  const checkRow =
    typeof execution.checkEach === "function"
      ? () => execution.checkEach()
      : () => execution.check();
  function collect(values, observe) {
    execution.check();
    const result = [];
    for (const quad of values) {
      checkRow();
      observe?.(quad, result.length);
      result.push(quad);
    }
    execution.check();
    return Object.freeze(result);
  }
  if (isCompactRdfGraph(dataset)) {
    const indexRows = (rowAt) => {
      const dispatch = createDispatchIndex(indexedTypeValues);
      const typeId = dataset.namedNodeId(RDF_VOCABULARY.type);
      for (let position = 0; position < dataset.size; position += 1) {
        execution.check();
        const row = rowAt(position);
        const predicate = dataset.rowTermId(row, 1);
        const type =
          predicate === typeId
            ? dataset.termById(dataset.rowTermId(row, 2))
            : undefined;
        dispatch.add(
          position,
          dataset.termById(predicate).value,
          type?.termType === "NamedNode" ? type.value : undefined,
        );
      }
      execution.check();
      return dispatch;
    };
    const dispatch = indexedTypeValues
      ? indexRows((position) => dataset.providerRowAt(position))
      : undefined;
    let replayDispatch;
    const providerStatement = (position) =>
      dataset.statementAt(dataset.providerRowAt(position));
    return Object.freeze({
      quads: { [Symbol.iterator]: () => dataset.statements() },
      javaEventSource: dataset.capturesJavaOccurrences ? "parser" : "iteration",
      *javaEvents() {
        if (dataset.hasJavaEvents) {
          for (const event of dataset.javaEvents()) {
            checkRow();
            yield event;
          }
        } else {
          let position = 0;
          for (const quad of dataset.statements()) {
            checkRow();
            yield { position: ++position, quad, row: dataset.rowOf(quad) };
          }
        }
      },
      javaBlankAllocations: () => dataset.javaBlankAllocations(),
      javaAllocationRuns: () => dataset.javaAllocationRuns(),
      matchedQuads: () => dataset.statements(true),
      /**
       * Filter in provider order, or in whole-graph match order when requested.
       * Checkpoint positions follow the requested traversal order.
       */
      indexedQuads({
        predicates = empty,
        typeValues = empty,
        predicateFilter,
        replay = false,
        interval = 0,
        checkBefore = false,
      }) {
        if (replay && interval > 0) {
          const rowAt = (position) => dataset.replayRowAt(position);
          replayDispatch ??= indexRows(rowAt);
          return selectedQuads(
            replayDispatch.positions(predicates, typeValues, predicateFilter),
            (position) => dataset.statementAt(rowAt(position)),
            dataset.size,
            interval,
            checkBefore,
          );
        }
        const positions = dispatch.positions(
          predicates,
          typeValues,
          predicateFilter,
        );
        return selectedQuads(
          replay
            ? dataset.sortProviderPositionsInReplayOrder(positions)
            : positions,
          providerStatement,
          dataset.size,
          interval,
          checkBefore,
        );
      },
      *unconsumedQuads(marks, interval = 0) {
        for (let position = 0; position < dataset.size; position += 1) {
          if (interval && (position + 1) % interval === 0) yield undefined;
          const row = dataset.providerRowAt(position);
          if (!marks[row]) yield dataset.statementAt(row);
        }
      },
      rowOf: (quad) => dataset.rowOf(quad),
      sourceOrdinalOf: (quad) => dataset.sourceOrdinalAt(dataset.rowOf(quad)),
      // Only repeated qualifying events need additional order coordinates.
      // Decode the selected rows on demand in authored evidence order.
      *sourceQuads({ predicates, typeValues, includeRepeats = true }) {
        const rows = [];
        for (const position of dispatch.positions(predicates, typeValues)) {
          checkRow();
          const row = dataset.providerRowAt(position);
          rows.push(row);
          const repeats = includeRepeats && dataset.evidenceRepeatsAt(row);
          if (repeats)
            for (let i = 0; i < repeats.length; i += 2) {
              checkRow();
              rows.push({ row, ordinal: repeats[i], order: repeats[i + 1] });
            }
        }
        const ordinal = (event) =>
          typeof event === "number"
            ? dataset.sourceOrdinalAt(event)
            : event.ordinal;
        rows.sort((a, b) => {
          checkRow();
          return ordinal(a) - ordinal(b) || (a.order ?? 0) - (b.order ?? 0);
        });
        for (const event of rows)
          yield dataset.statementAt(
            typeof event === "number" ? event : event.row,
          );
      },
      createRowMarks: () => dataset.createRowMarks(),
      termId: (term) => dataset.termId(term),
      termById: (id) => dataset.termById(id),
      forEachMatchingRow: (...args) => dataset.forEachMatchingRow(...args),
      forEachOutgoingRow: (...args) => dataset.forEachOutgoingRow(...args),
      firstObjectId: (s, p) => dataset.firstObjectId(s, p),
      outgoing: (subject, predicate) => {
        execution.check();
        execution.check();
        let rows;
        const predicateId =
          predicate === undefined ? undefined : dataset.namedNodeId(predicate);
        const tuples = dataset.subjectTuples(dataset.termId(subject));
        for (let index = 0; index < tuples.length; index += 5) {
          // The original collection checked every outgoing row, even those
          // excluded by the predicate. Keep that cancellation cadence.
          execution.check();
          if (predicate === undefined || tuples[index + 2] === predicateId)
            (rows ??= []).push(tuples[index]);
        }
        execution.check();
        return rows ? new OutgoingRows(dataset, rows) : empty;
      },
    });
  }
  const singletons = new Map();
  let indexSingletons =
    nativeProjection &&
    Object.getPrototypeOf(dataset) === nativeDatasetPrototype;
  let uniformNamedSingletons = indexSingletons,
    uniformPredicate,
    uniformObject;
  const observe = !indexSingletons
    ? undefined
    : (quad) => {
        if (!indexSingletons) return;
        // A one-quad subject has only one possible match order. The interpreter
        // passes its private projected dataset, whose RDF/JS terms are immutable.
        // Multi-quad subjects retain the provider's native rematerialized order.
        const subject = quad.subject;
        const subjectPrototype = Object.getPrototypeOf(subject);
        const value = nativeSubjectValue(subject, subjectPrototype);
        // Foreign terms may carry a provider-specific `id` that participates in
        // matching. Keep their exact native query path, including mixed inputs.
        if (value === undefined) {
          uniformNamedSingletons = false;
          singletons.clear();
          indexSingletons = false;
          return;
        }
        const subjectType = subject.termType;
        let terms = singletons.get(subjectType);
        if (!terms) singletons.set(subject.termType, (terms = new Map()));
        const duplicate = terms.has(value);
        terms.set(value, duplicate ? null : quad);
        if (uniformNamedSingletons) {
          for (const field of quadFields) {
            const descriptor = Object.getOwnPropertyDescriptor(quad, field);
            if (!descriptor || !Object.hasOwn(descriptor, "value")) {
              uniformNamedSingletons = false;
              break;
            }
          }
          if (
            !uniformNamedSingletons ||
            duplicate ||
            subjectType !== "NamedNode" ||
            subjectPrototype !== nativeNamedNodePrototype ||
            typeof value !== "string" ||
            providerIdentifierPrefix.test(value) ||
            quad.graph !== nativeDefaultGraph
          )
            uniformNamedSingletons = false;
          else {
            const predicate = nativeNamedValue(quad.predicate),
              object = nativeNamedValue(quad.object);
            if (
              typeof predicate !== "string" ||
              typeof object !== "string" ||
              providerIdentifierPrefix.test(predicate) ||
              providerIdentifierPrefix.test(object)
            )
              uniformNamedSingletons = false;
            else if (uniformPredicate === undefined) {
              uniformPredicate = predicate;
              uniformObject = object;
            } else if (
              uniformPredicate !== predicate ||
              uniformObject !== object
            )
              uniformNamedSingletons = false;
          }
        }
      };
  // Classify under the existing per-quad deadline/cancellation checkpoints,
  // rather than adding an unchecked pass over the complete dataset.
  const dispatch = indexedTypeValues
    ? createDispatchIndex(indexedTypeValues)
    : undefined;
  const observeDispatch = (index, quad, position) => {
    const predicate = quad.predicate.value;
    index.add(
      position,
      predicate,
      predicate === RDF_VOCABULARY.type && quad.object.termType === "NamedNode"
        ? quad.object.value
        : undefined,
    );
  };
  const quads = collect(
    dataset,
    dispatch
      ? (quad, position) => {
          observe?.(quad);
          observeDispatch(dispatch, quad, position);
        }
      : observe,
  );
  const subjects = new Map();
  let matched, matchedDispatch;
  const view = Object.freeze({
    quads,
    javaEventSource: "iteration",
    *javaEvents() {
      const selected = readForeignJavaEvents(dataset);
      if (selected) {
        for (const event of selected) {
          checkRow();
          yield event;
        }
      } else {
        let position = 0;
        for (const quad of quads) {
          checkRow();
          yield { position: ++position, quad };
        }
      }
    },
    javaBlankAllocations: () => empty.values(),
    javaAllocationRuns: () => empty.values(),
    // A caller-supplied DatasetCore supplies its own iteration order and
    // carries no additional parser-owned occurrence information.
    sourceQuads: (selection) => view.indexedQuads(selection),
    matchedQuads() {
      execution.check();
      if (matched !== undefined) return matched;
      const canReplayNativeMatch =
        nativeProjection &&
        Object.getPrototypeOf(dataset) === nativeDatasetPrototype &&
        !("id" in nativeDefaultGraph) &&
        !Object.hasOwn(nativeDefaultGraph, "termType") &&
        Object.getPrototypeOf(nativeDefaultGraph) ===
          nativeDefaultGraphPrototype &&
        Object.getOwnPropertyDescriptor(nativeDefaultGraphPrototype, "termType")
          ?.value === "DefaultGraph" &&
        Object.getOwnPropertyDescriptor(nativeNamedNodePrototype, "termType")
          ?.value === "NamedNode" &&
        typeof nativeAdd === "function" &&
        Object.getOwnPropertyDescriptor(nativeDatasetPrototype, "add")
          ?.value === nativeAdd &&
        Object.getOwnPropertyDescriptor(Array.prototype, "values")?.value ===
          nativeArrayIterator &&
        Object.getOwnPropertyDescriptor(Array.prototype, Symbol.iterator)
          ?.value === nativeArrayIterator &&
        nativeReadMethods.every(
          ([name, method]) =>
            typeof method === "function" &&
            !Object.hasOwn(dataset, name) &&
            Object.getOwnPropertyDescriptor(nativeDatasetPrototype, name)
              ?.value === method,
        );
      // Reindexing retains subject order only when each subject has one quad
      // and the two constant terms never occur as subjects. There is no inner
      // subject order to change, and constants cannot gain an earlier rank.
      const alreadyInReplayOrder =
        uniformNamedSingletons &&
        uniformPredicate !== undefined &&
        !singletons.get("NamedNode")?.has(uniformPredicate) &&
        !singletons.get("NamedNode")?.has(uniformObject);
      let ordered;
      if (canReplayNativeMatch && alreadyInReplayOrder) {
        ordered = quads;
      } else if (
        canReplayNativeMatch &&
        quads.every(
          (quad) =>
            Object.getOwnPropertyDescriptor(quad, "graph")?.value ===
            nativeDefaultGraph,
        )
      ) {
        ordered = replayDefaultGraphOrder(quads);
      } else {
        ordered = dataset.match(null, null, null, null);
      }
      if (ordered === quads) {
        execution.check();
        for (let position = 0; position < quads.length; position++) checkRow();
        execution.check();
        matchedDispatch = dispatch;
        return (matched = quads);
      }
      const index = indexedTypeValues
        ? createDispatchIndex(indexedTypeValues)
        : undefined;
      matched = collect(
        ordered,
        index
          ? (quad, position) => observeDispatch(index, quad, position)
          : undefined,
      );
      matchedDispatch = index;
      return matched;
    },
    indexedQuads({
      predicates = empty,
      typeValues = empty,
      predicateFilter,
      replay = false,
      interval = 0,
      checkBefore = false,
    }) {
      const statements = replay ? view.matchedQuads() : quads;
      const index = replay ? matchedDispatch : dispatch;
      return selectedQuads(
        index.positions(predicates, typeValues, predicateFilter),
        (position) => statements[position],
        statements.length,
        interval,
        checkBefore,
      );
    },
    outgoing(subject, predicate) {
      execution.check();
      // Validated RDF subjects are named/blank nodes; their type and value, not
      // object identity or a delimiter-concatenated key, define equality.
      let terms = subjects.get(subject.termType);
      if (!terms) subjects.set(subject.termType, (terms = new Map()));
      let entry = terms.get(subject.value);
      if (!entry) {
        const singleton = singletons
          .get(subject.termType)
          ?.get(nativeSubjectValue(subject));
        const nativeSingleton = singleton && dataset.match === nativeMatch;
        let stablePredicateValue;
        if (nativeSingleton) {
          const predicate = Object.getOwnPropertyDescriptor(
            singleton,
            "predicate",
          );
          if (
            predicate &&
            Object.hasOwn(predicate, "value") &&
            predicate.value &&
            typeof predicate.value === "object"
          ) {
            const value = Object.getOwnPropertyDescriptor(
              predicate.value,
              "value",
            );
            if (
              value &&
              Object.hasOwn(value, "value") &&
              typeof value.value === "string"
            )
              stablePredicateValue = value.value;
          }
        }
        if (nativeSingleton && stablePredicateValue !== undefined) {
          // Both private results are the same frozen singleton. Preserve every
          // original collection/index checkpoint without duplicate arrays/Maps.
          execution.check();
          const all = [];
          execution.check();
          all.push(singleton);
          execution.check();
          Object.freeze(all);
          execution.check();
          const singletonPredicate = stablePredicateValue;
          execution.check();
          entry = { all, predicates: undefined, singletonPredicate };
          terms.set(subject.value, entry);
        } else {
          const all = collect(
            nativeSingleton
              ? [singleton]
              : dataset.match(subject, null, null, null),
          );
          const predicates = new Map();
          for (const quad of all) {
            execution.check();
            let values = predicates.get(quad.predicate.value);
            if (!values) predicates.set(quad.predicate.value, (values = []));
            values.push(quad);
          }
          for (const values of predicates.values()) Object.freeze(values);
          execution.check();
          entry = { all, predicates, singletonPredicate: undefined };
          terms.set(subject.value, entry);
        }
      }
      return predicate === undefined
        ? entry.all
        : entry.predicates === undefined
          ? entry.singletonPredicate === predicate
            ? entry.all
            : empty
          : (entry.predicates.get(predicate) ?? empty);
    },
  });
  return view;
}
