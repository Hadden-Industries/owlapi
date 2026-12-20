import { OWLSyntaxError } from "../../io/errors.js";
import { OWLObjectKind } from "../../model/kinds.js";
import { documentBlankNodeName } from "../rdfjs/dataModel.js";
import { isCompactRdfGraph } from "../rdfjs/compactRdfGraph.js";
import { termToId } from "../rdfjs/datasetCore.js";
import {
  OWL_VOCABULARY as O,
  RDF_VOCABULARY as R,
} from "../rdfjs/vocabulary.js";
import { JavaRdfOrder } from "./javaRdfOrder.js";
import { javaSynonym } from "./javaRdfVocabulary.js";

const named = (term) => term.termType === "NamedNode";
const references = new Set([
  O.backwardCompatibleWith,
  O.incompatibleWith,
  O.priorVersion,
]);

// Keep explicit-header selection independent of import ordering. Ties use
// the document's own spelling, never the generated per-document scope.
export function compareHeaders(left, right) {
  const a = documentBlankNodeName(left),
    b = documentBlankNodeName(right);
  const x = a?.name ?? left.value,
    y = b?.name ?? right.value;
  if (x.length !== y.length) return x.length - y.length;
  for (let i = 0; i < x.length;) {
    const point = x.codePointAt(i);
    if (point !== y.codePointAt(i)) return point - y.codePointAt(i);
    i += point > 0xffff ? 2 : 1;
  }
  if (left.termType !== right.termType) return named(left) ? -1 : 1;
  return Number(Boolean(b?.generated)) - Number(Boolean(a?.generated));
}

// One observer per pass. Discovery retains no live RDF claims or mutable
// model state for reconstruction. Only typed ontology facts need indexing.
export class JavaRdfHeaders {
  #input;
  #explicit = new Map();
  #candidates = new Map();
  #versions = new Map();
  #malformed = new Set();
  #references = [];
  #properties = new Set();
  #selected;
  #excluded = new Set();
  #collected = new WeakSet();
  #multiple = false;
  constructor(input) {
    this.#input = input;
  }

  observe(subject, predicate, object, authoredObject) {
    if (predicate === R.type && named(object)) {
      if (object.value === O.Ontology) {
        const key = termToId(subject);
        this.#explicit.set(key, subject);
        this.#candidates.set(key, subject);
      } else if (object.value === O.OntologyProperty && named(subject))
        this.#properties.add(subject.value);
    } else if (predicate === O.imports) {
      if (!named(object)) this.#malformed.add(termToId(subject));
      else {
        this.#candidates.set(termToId(subject), subject);
        this.#candidates.set(termToId(object), object);
      }
    } else if (predicate === O.versionIRI && object.termType !== "Literal") {
      const key = termToId(subject);
      let versions = this.#versions.get(key);
      if (!versions) this.#versions.set(key, (versions = new Map()));
      // The physical count precedes synonym conversion. A single authored
      // spelling still publishes the converted Java resource.
      versions.set(termToId(authoredObject), object);
    } else if (references.has(predicate) && object.termType !== "Literal")
      this.#references.push([subject, object]);
  }

  get deferred() {
    return this.#candidates.size > 1;
  }

  async select(diagnostics) {
    const { execution, documentIRI, retrievalIRI, configuration } = this.#input;
    const referenced = new Set();
    for (const [s, o] of this.#references) {
      const turn = execution.cooperate();
      if (turn) await turn;
      if (this.#explicit.has(termToId(s))) referenced.add(termToId(o));
    }
    // A user-defined ontology property can be declared after its uses.
    // Restrict the lookup to the explicit headers it could disqualify.
    if (this.#properties.size)
      for (const term of this.#explicit.values()) {
        const pause = execution.cooperate();
        if (pause) await pause;
        const { dataset } = this.#input;
        const rows = isCompactRdfGraph(dataset)
          ? dataset.matchingStatementsJava(term, undefined, execution)
          : dataset.match(term, null, null, null);
        for (const row of rows instanceof Promise ? await rows : rows) {
          const turn = execution.cooperate();
          if (turn) await turn;
          if (
            row.object.termType !== "Literal" &&
            this.#properties.has(javaSynonym(row.predicate.value))
          )
            referenced.add(
              termToId(
                named(row.object)
                  ? {
                      termType: "NamedNode",
                      value: javaSynonym(row.object.value),
                    }
                  : row.object,
              ),
            );
        }
      }
    const names = [];
    let best, base, retrieval;
    for (const [key, term] of this.#explicit) {
      const turn = execution.cooperate();
      if (turn) await turn;
      if (referenced.has(key)) continue;
      names.push(term.value);
      if (named(term) && term.value === documentIRI?.value) base = term;
      if (named(term) && term.value === retrievalIRI?.value) retrieval = term;
      if (!best || compareHeaders(term, best) < 0) best = term;
    }
    this.#multiple = this.#explicit.size > 1;
    // Q4 selects between competing explicit headers only. An earlier
    // import can otherwise establish the first candidate before rdf:type.
    const explicit = base ?? retrieval ?? best;
    this.#selected = this.#multiple
      ? explicit
      : this.#candidates.values().next().value;
    if (!this.#selected) return;
    if (names.length > 1 && configuration.collectWarnings)
      diagnostics?.push({
        candidateOntologyIRIs: names,
        code: "RDF_MULTIPLE_ONTOLOGY_HEADERS",
        message:
          "The RDF graph declared more than one OWL ontology header and one was selected",
        observed: names.length,
        selectedOntologyIRI: this.#selected.value,
        severity: "warning",
      });
    if (
      this.#malformed.has(termToId(this.#selected)) ||
      (explicit && this.#malformed.has(termToId(explicit)))
    )
      throw new OWLSyntaxError("owl:imports requires an IRI object", {
        predicate: O.imports,
      });
    // A reference can exclude a sole header from the choice without
    // releasing its own resource fields from physical validation.
    const versionOwner = this.#multiple
      ? explicit
      : this.#explicit.values().next().value;
    if (versionOwner && versionOwner !== this.#selected)
      this.#version(versionOwner);
    return execution.afterFactoryCall(this.#id(this.#selected));
  }

  #version(term) {
    const versions = term && this.#versions.get(termToId(term));
    if (versions?.size > 1)
      throw new OWLSyntaxError("An ontology header has multiple version IRIs", {
        observed: versions.size,
      });
    const version = versions?.values().next().value;
    if (!term || !named(term)) {
      if (version)
        throw new OWLSyntaxError(
          "An anonymous ontology cannot declare a version IRI",
        );
      return;
    }
    if (version && !named(version))
      throw new OWLSyntaxError("owl:versionIRI requires an IRI object", {
        predicate: O.versionIRI,
      });
    return version;
  }

  #id(term) {
    const { iriFactory, guardedFactory, ontologyID } = this.#input;
    const version = this.#version(term);
    if (!term || !named(term))
      return ontologyID && ontologyID.ontologyIRI === undefined
        ? ontologyID
        : guardedFactory.getOWLOntologyID();
    if (
      ontologyID?.ontologyIRI?.value === term.value &&
      ontologyID.versionIRI?.value === version?.value
    )
      return ontologyID;
    return guardedFactory.getOWLOntologyID(
      iriFactory.create(term.value),
      version ? iriFactory.create(version.value) : undefined,
    );
  }

  owns(term) {
    if (!this.#candidates.size) return false;
    return this.#multiple
      ? this.#selected && termToId(this.#selected) === termToId(term)
      : this.#candidates.has(termToId(term));
  }
  // Eligible values are drained together. A copied predicate snapshot
  // may still deliver later visits, each with its own fallback decision.
  beginCollection(subject) {
    if (this.#collected.has(subject)) return false;
    this.#collected.add(subject);
    return true;
  }
  attach(annotation) {
    this.#input.transaction.addAnnotation(annotation);
    if (annotation.value.kind === OWLObjectKind.IRI)
      this.#excluded.add(annotation.value.value);
  }

  async finish(original, lookup) {
    if (!original) return;
    const { transaction, execution } = this.#input;
    transaction.setOntologyID(original);
    if (!this.deferred) return;
    if (
      this.#multiple ||
      !named(this.#selected) ||
      !this.#excluded.has(this.#selected.value)
    )
      return Object.freeze([original]);
    // A removed first choice makes the order of the copied set observable.
    const make = (copySize) =>
      new JavaRdfOrder({
        set: true,
        copySize,
        check: () => execution.checkEach(),
      });
    const initial = make(),
      remaining = make(this.#candidates.size);
    for (const term of this.#candidates.values()) {
      const turn = execution.cooperate();
      if (turn) await turn;
      const key = lookup(term);
      await initial.ensure(key, key.spread, () => term, execution);
    }
    for (const entry of initial.entries(512)) {
      const turn = entry ? execution.cooperate() : execution.cooperateBatch();
      if (turn) await turn;
      if (!entry) continue;
      const [key, term] = entry;
      await remaining.ensure(key, key.spread, () => term, execution);
    }
    for (const iri of this.#excluded) {
      const turn = execution.cooperate();
      if (turn) await turn;
      const term = this.#candidates.get(
        termToId({ termType: "NamedNode", value: iri }),
      );
      if (term) remaining.delete(lookup(term));
    }
    const candidates = [];
    for (const entry of remaining.entries(512)) {
      const turn = entry ? execution.cooperate() : execution.cooperateBatch();
      if (turn) await turn;
      if (entry)
        candidates.push(await execution.afterFactoryCall(this.#id(entry[1])));
    }
    transaction.setOntologyID(
      candidates[0] ?? (await execution.afterFactoryCall(this.#id())),
    );
    return Object.freeze(candidates);
  }
}
