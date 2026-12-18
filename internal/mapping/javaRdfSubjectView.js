import { termToId } from "../rdfjs/datasetCore.js";
import { OWL_VOCABULARY } from "../rdfjs/vocabulary.js";
import { runCooperativeSteps } from "../eventLoopTurn.js";
import { isRestrictionOperand, isScopedListHead } from "./javaRdfPending.js";

const empty = Object.freeze([]);

// Each structural pass visits only the subjects it reaches. Index references
// to their existing statements, including an empty index for a missing subject.
// Only an alias needs a separate row. Converted literal equality is a
// lookup rule and never changes the authored datatype on another row.
export function createJavaSubjectView(
  read,
  canonical,
  execution,
  authoredOperand,
  authoredMatches,
) {
  const subjects = new Map();
  const origins = new WeakMap();

  function* index(rows, cooperative = false) {
    const seen = new Map();
    const all = [];
    const predicates = new Map();
    const occurrences = new Map();
    let authoredSources, sourcePositions;
    for (const raw of rows) {
      if (cooperative) {
        const turn = execution.cooperate();
        if (turn) yield turn;
      } else execution.checkEach();
      const { predicate, object } = canonical(raw);
      if (
        authoredOperand &&
        predicate.term.value === OWL_VOCABULARY.annotatedSource
      ) {
        authoredSources ??= [];
        sourcePositions ??= new Map();
        const key = termToId(raw.object);
        let position = sourcePositions.get(key);
        if (position === undefined) {
          position = authoredSources.length;
          sourcePositions.set(key, position);
        }
        authoredSources[position] = raw.object;
      }
      let objects = seen.get(predicate);
      if (!objects) seen.set(predicate, (objects = new Set()));
      const identity =
        authoredOperand && isScopedListHead(predicate.term.value)
          ? termToId(raw.object)
          : object;
      if (objects.has(identity)) continue;
      objects.add(identity);

      const term = raw.object.termType === "Literal" ? raw.object : object.term;
      let row = raw;
      if (
        predicate.term.value !== raw.predicate.value ||
        !term.equals(raw.object)
      ) {
        row = {
          subject: raw.subject,
          predicate: predicate.term,
          object: term,
          graph: raw.graph,
        };
        origins.set(row, raw);
      }
      all.push(row);
      let matches = predicates.get(row.predicate.value);
      if (!matches) predicates.set(row.predicate.value, (matches = []));
      matches.push(row);
      let typed = occurrences.get(row.predicate.value);
      if (!typed) occurrences.set(row.predicate.value, (typed = {}));
      const kind = row.object.termType === "Literal" ? "literal" : "resource";
      typed[kind] = typed[kind] === undefined ? row : null;
    }
    return {
      all,
      predicates,
      occurrences,
      authoredSources: authoredSources ?? empty,
    };
  }

  function subjectIndex(subject) {
    execution.checkEach();
    const key = read.termId?.(subject) ?? termToId(subject);
    let entry = subjects.get(key);
    if (!entry)
      subjects.set(key, (entry = index(read.outgoing(subject)).next().value));
    return entry;
  }

  function* prepare(subject, key) {
    const rows = authoredMatches
      ? authoredMatches(subject)
      : read.outgoing(subject);
    const selected = rows instanceof Promise ? yield rows : rows;
    subjects.set(key, yield* index(selected, true));
  }

  function outgoing(subject, predicate) {
    const entry = subjectIndex(subject);
    if (authoredOperand && isRestrictionOperand(predicate)) {
      // A/B/A events and consumer-generated literals cannot be recovered
      // from distinct graph rows. Freeze the selected input for validation.
      const selected = (entry.operands ??= new Map());
      if (!selected.has(predicate)) {
        const value = authoredOperand(subject, predicate);
        if (value) origins.set(value.row, value.source);
        selected.set(predicate, value ? [value.row] : empty);
      }
      return selected.get(predicate);
    }
    return predicate === undefined
      ? entry.all
      : (entry.predicates.get(predicate) ?? empty);
  }

  return {
    ...read,
    outgoing,
    prepareOutgoing(subject) {
      execution.checkEach();
      const key = read.termId?.(subject) ?? termToId(subject);
      if (!subjects.has(key)) return runCooperativeSteps(prepare(subject, key));
    },
    hasAuthoredLiteral: (subject, predicate) =>
      subjectIndex(subject).occurrences.get(predicate)?.literal !== undefined,
    authoredAnnotationSources: (subject) =>
      subjectIndex(subject).authoredSources,
    constructorOccurrence(subject, predicate, kind) {
      if (authoredOperand && isRestrictionOperand(predicate)) {
        const row = outgoing(subject, predicate)[0];
        if (
          row &&
          (kind === "restriction" ||
            (row.object.termType === "Literal") === (kind === "literal"))
        )
          return row;
        return undefined;
      }
      return subjectIndex(subject).occurrences.get(predicate)?.[kind];
    },
    constructorOutgoing(subject, predicate, kind) {
      const rows = outgoing(subject, predicate);
      if (kind === "restriction" || !rows.length) return rows;
      const entry = subjectIndex(subject);
      const views = (entry.typedRows ??= new Map());
      let typed = views.get(predicate);
      if (!typed) views.set(predicate, (typed = {}));
      const literal = kind === "literal";
      return (typed[kind] ??= rows.filter(({ object }) => {
        execution.checkEach();
        return (object.termType === "Literal") === literal;
      }));
    },
    origin: (row) => origins.get(row) ?? row,
    release: () => subjects.clear(),
  };
}
