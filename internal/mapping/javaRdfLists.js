import { OWLSyntaxError } from "../../io/errors.js";
import { termToId } from "../rdfjs/datasetCore.js";
import {
  OWL_VOCABULARY as owl,
  RDF_VOCABULARY as rdf,
} from "../rdfjs/vocabulary.js";

/** Both reconstruction paths check distinct RDF statements, before Java conversion. */
export function requireSingleTriple(predicate, observed) {
  if (observed !== 1)
    throw new OWLSyntaxError(
      `Expected exactly one RDF triple for ${predicate}`,
      { observed, predicate },
    );
}

/** Only an unstructured named tail in compatible mode can stand in for nil. */
export function recoverListTerminator(
  term,
  nonempty,
  unstructured,
  configuration,
  diagnostics,
  collectWarning = configuration.collectWarnings,
) {
  if (
    configuration.parsingMode !== "compatible" ||
    term.termType !== "NamedNode" ||
    !nonempty ||
    !unstructured
  )
    throw new OWLSyntaxError(
      "An RDF collection must terminate in rdf:nil and use blank list nodes",
    );
  if (collectWarning)
    diagnostics.push({
      code: "RDF_LIST_NON_NIL_TERMINATOR",
      message:
        "A legacy RDF list ended at an unstructured IRI instead of rdf:nil",
      severity: "warning",
      terminator: term.value,
    });
}

// Keep the common singleton cheap. The selected graph's physical row
// distinguishes RDF spellings even when Java converts two literals alike.
// Foreign DatasetCore iteration may have no row ID.
class Links {
  resources = new Map();
  literals = new Map();
  #admissions = new Map();

  add({ subject, object, row, quad }) {
    // The converted value is shared, but another statement can have
    // supplied its first spelling. Keep this link's own literal term.
    if (quad.object.termType === "Literal" && object.term !== quad.object)
      object = { term: quad.object, value: object.value };
    const table =
      object.term.termType === "Literal" ? this.literals : this.resources;
    // Foreign links are already grouped by subject. Both original terms
    // have self-delimiting RDF/JS encodings, before alias conversion.
    const identity = row ?? termToId(quad.predicate) + termToId(quad.object);
    const admission = this.#admissions.get(subject);
    if (admission && admission.identity !== identity)
      (admission.conflicts ??= new Set()).add(identity);
    const link = table.get(subject);
    if (!link) {
      const entry = { identity, object };
      if (
        quad.object.termType === "NamedNode" &&
        object.term.value !== quad.object.value
      )
        entry.authoredObject = quad.object;
      table.set(subject, entry);
    } else if (link.identity !== identity)
      (link.others ??= new Map()).set(identity, object);
  }

  count(cell) {
    const resource = this.resources.get(cell),
      literal = this.literals.get(cell);
    return (
      (resource ? 1 + (resource.others?.size ?? 0) : 0) +
      (literal ? 1 + (literal.others?.size ?? 0) : 0)
    );
  }

  resource(cell, consume) {
    const link = this.resources.get(cell);
    if (consume && link) this.resources.delete(cell);
    return link?.object;
  }

  single(cell, predicate) {
    requireSingleTriple(predicate, this.count(cell));
    return this.resources.get(cell) ?? this.literals.get(cell);
  }

  capture(cell, link) {
    let admission = this.#admissions.get(cell);
    if (!admission) {
      admission = { identity: link.identity };
      this.#admissions.set(cell, admission);
    }
    return admission;
  }
}

/** Document-local first and rest indexes, independent of pending predicates.
 * Chain validation reads the intact links. Reifier readers can separately
 * consume resource links while retaining a literal first value.
 */
export class JavaRdfLists {
  #first = new Links();
  #rest = new Links();
  #admittedCells = new Map();
  #namedLinkSubjects;
  #input;

  constructor(input) {
    this.#input = input;
  }

  add(event) {
    const predicate = event.predicate.term.value;
    if (predicate === rdf.first) this.#first.add(event);
    else if (predicate === rdf.rest) this.#rest.add(event);
    else throw new TypeError("Expected an RDF list link");
    // XML can redirect the live link and Java can normalize the rest IRI.
    // Named-tail validation checks the original physical subject either way.
    const { subject } = event.quad;
    if (subject.termType === "NamedNode")
      (this.#namedLinkSubjects ??= new Set()).add(subject.value);
  }

  firstResource(cell, consume = false) {
    return this.#first.resource(cell, consume);
  }
  firstLiteral(cell) {
    return this.#first.literals.get(cell)?.object;
  }
  restResource(cell, consume = false) {
    return this.#rest.resource(cell, consume);
  }
  restLiteral(cell) {
    return this.#rest.literals.get(cell)?.object;
  }

  // These callbacks complete in the list index. A rule on the same
  // receiver must still validate its direct annotation values. A literal
  // rdf:rest is already visible in the ordinary literal store.
  *ruleFields(owner) {
    for (const [predicate, link] of [
      [rdf.first, this.#first.resources.get(owner)],
      [rdf.first, this.#first.literals.get(owner)],
      [rdf.rest, this.#rest.resources.get(owner)],
    ]) {
      if (!link) continue;
      yield { predicate, object: link.object };
      if (link.others)
        for (const object of link.others.values()) yield { predicate, object };
    }
  }

  // Structural readers project aliases and converted literals together.
  // Validate against the same physical links as the chain reader first.
  checkCell(cell) {
    requireSingleTriple(rdf.first, this.#first.count(cell));
    requireSingleTriple(rdf.rest, this.#rest.count(cell));
  }

  admittedCell(cell) {
    const first = this.#first.single(cell, rdf.first);
    const rest = this.#rest.single(cell, rdf.rest);
    let admission = this.#admittedCells.get(cell);
    if (!admission) {
      admission = {
        first: first.object.term,
        rest: rest.object.term,
        authoredRest: rest.authoredObject ?? rest.object.term,
        firstLink: this.#first.capture(cell, first),
        restLink: this.#rest.capture(cell, rest),
      };
      this.#admittedCells.set(cell, admission);
    }
    return admission;
  }

  validateAdmittedCell(admission) {
    if (admission.validated) return;
    requireSingleTriple(
      rdf.first,
      1 + (admission.firstLink.conflicts?.size ?? 0),
    );
    requireSingleTriple(
      rdf.rest,
      1 + (admission.restLink.conflicts?.size ?? 0),
    );
    admission.validated = true;
  }

  validateAdmittedTail(value) {
    if (this.hasNamedLinks(value))
      throw new OWLSyntaxError(
        "An RDF collection must terminate in rdf:nil and use blank list nodes",
      );
  }

  hasNamedLinks(value) {
    return this.#namedLinkSubjects?.has(value) ?? false;
  }

  async readChain(head, decode, authoredHead = head.term, legacy = false) {
    const { configuration, diagnostics, execution, limits } = this.#input;
    const path = new Set(),
      properties = [];
    let cell = head;
    let authored = authoredHead;
    while (!(authored.termType === "NamedNode" && authored.value === rdf.nil)) {
      const pause = execution.cooperate();
      if (pause) await pause;
      if (cell.term.termType !== "BlankNode") {
        recoverListTerminator(
          authored,
          path.size > 0,
          !this.hasNamedLinks(authored.value),
          configuration,
          diagnostics,
        );
        break;
      }
      if (path.has(cell)) throw new OWLSyntaxError("Cyclic RDF list");
      path.add(cell);
      limits.checkRdfListLength(configuration, path.size);
      const { object: item } = this.#first.single(cell, rdf.first);
      const next = this.#rest.single(cell, rdf.rest);
      if (!(legacy && item.term.termType === "Literal")) {
        limits.checkExpressionDepth(configuration, 1);
        if (
          item.term.termType !== "NamedNode" &&
          item.term.termType !== "BlankNode"
        )
          throw new OWLSyntaxError(
            "Invalid RDF term for an object property expression",
          );
        properties.push(decode(item));
      }
      cell = next.object;
      authored = next.authoredObject ?? cell.term;
    }
    limits.requireListArity(properties, 2, owl.propertyChainAxiom);
    return properties;
  }
}
