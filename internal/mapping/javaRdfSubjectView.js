import { termToId } from "../rdfjs/datasetCore.js";
import { OWL_VOCABULARY, RDF_NAMESPACE } from "../rdfjs/vocabulary.js";
import { OWLSyntaxError } from "../../io/errors.js";
import { requireSingleTriple } from "./javaRdfLists.js";
import { runCooperativeSteps } from "../eventLoopTurn.js";
import { isRestrictionOperand, isScopedListHead } from "./javaRdfPending.js";

const empty = Object.freeze([]);
const legacySource = RDF_NAMESPACE + "subject";

// Each field falls back independently, only for an axiom owner. The two
// adapters return either physical terms or pending events without claiming.
export function readJavaReifierFields(legacy, lookup, termOf) {
  function select(modern, alternate, required = true) {
    let predicate = modern;
    let entry = lookup(predicate);
    if (!entry.count && legacy) {
      predicate = alternate;
      entry = lookup(predicate);
    }
    if (entry.count) requireSingleTriple(predicate, entry.count);
    else if (required) requireSingleTriple(modern, 0);
    return entry.value;
  }
  const source = select(OWL_VOCABULARY.annotatedSource, legacySource, false);
  if (!source || termOf(source).termType === "Literal") return;
  const property = select(
    OWL_VOCABULARY.annotatedProperty,
    RDF_NAMESPACE + "predicate",
  );
  if (termOf(property).termType !== "NamedNode")
    throw new OWLSyntaxError("An annotated property must be an IRI", {
      predicate: OWL_VOCABULARY.annotatedProperty,
    });
  const target = select(
    OWL_VOCABULARY.annotatedTarget,
    RDF_NAMESPACE + "object",
  );
  return { source, property, target };
}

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

  function* index(rows) {
    const seen = new Map();
    const all = [];
    const kinds = { literal: [], resource: [] };
    const predicates = new Map();
    const occurrences = new Map();
    let authoredSources;
    for (const raw of rows) {
      const turn = execution.cooperate();
      if (turn) yield turn;
      const { predicate, object } = canonical(raw);
      if (
        authoredOperand &&
        (predicate.term.value === OWL_VOCABULARY.annotatedSource ||
          predicate.term.value === legacySource)
      ) {
        authoredSources ??= new Map();
        let sources = authoredSources.get(predicate.term.value);
        if (!sources)
          authoredSources.set(predicate.term.value, (sources = new Map()));
        sources.set(termToId(raw.object), raw.object);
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
      kinds[kind].push(row);
      const prior = typed[kind];
      if (prior !== undefined) {
        const byKind = (typed.rows ??= {});
        (byKind[kind] ??= [prior]).push(row);
      }
      typed[kind] = typed[kind] === undefined ? row : null;
    }
    return {
      all,
      kinds,
      predicates,
      occurrences,
      authoredSources,
    };
  }

  function subjectIndex(subject) {
    execution.checkEach();
    const key = read.termId?.(subject) ?? termToId(subject);
    const entry = subjects.get(key);
    if (!entry)
      throw new Error("Unprepared Java RDF subject: " + subject.value);
    return entry;
  }

  function* prepare(subject, key) {
    const rows = authoredMatches
      ? authoredMatches(subject)
      : read.outgoing(subject);
    const selected = rows instanceof Promise ? yield rows : rows;
    subjects.set(key, yield* index(selected));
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

  function ensurePrepared(subject) {
    execution.checkEach();
    const key = read.termId?.(subject) ?? termToId(subject);
    if (!subjects.has(key)) return runCooperativeSteps(prepare(subject, key));
  }

  function orderedOutgoing(subject, predicate) {
    const ready = ensurePrepared(subject);
    return ready
      ? ready.then(() => outgoing(subject, predicate))
      : outgoing(subject, predicate);
  }

  return {
    ...read,
    outgoing,
    ensurePrepared,
    orderedOutgoing,
    hasAuthoredLiteral: (subject, predicate) =>
      subjectIndex(subject).occurrences.get(predicate)?.literal !== undefined,
    authoredReifierFields(subject, legacy) {
      const { authoredSources, predicates } = subjectIndex(subject);
      return readJavaReifierFields(
        legacy,
        (predicate) => {
          const terms = authoredSources?.get(predicate);
          if (terms)
            return { count: terms.size, value: terms.values().next().value };
          const rows = predicates.get(predicate) ?? empty;
          return { count: rows.length, value: rows[0]?.object };
        },
        (term) => term,
      );
    },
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
      if (predicate === undefined) return subjectIndex(subject).kinds[kind];
      const rows = outgoing(subject, predicate);
      if (kind === "restriction" || !rows.length) return rows;
      if (authoredOperand && isRestrictionOperand(predicate))
        return (rows[0].object.termType === "Literal") === (kind === "literal")
          ? rows
          : empty;
      const typed = subjectIndex(subject).occurrences.get(predicate);
      const one = typed?.[kind];
      if (one === undefined) return empty;
      return one === null ? typed.rows[kind] : [one];
    },
    origin: (row) => origins.get(row) ?? row,
    release: () => subjects.clear(),
  };
}
