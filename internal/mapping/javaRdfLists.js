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
  if (configuration.collectWarnings)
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
    const link = table.get(subject);
    if (!link) table.set(subject, { identity, object });
    else if (link.identity !== identity)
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
    return (this.resources.get(cell) ?? this.literals.get(cell)).object;
  }
}

/** Document-local first and rest indexes, independent of pending predicates.
 * Chain validation reads the intact links. Reifier readers can separately
 * consume resource links while retaining a literal first value.
 */
export class JavaRdfLists {
  #first = new Links();
  #rest = new Links();
  #redirectedLinkOwners;
  #input;

  constructor(input) {
    this.#input = input;
  }

  add(event, authoredOwner = event.subject) {
    const predicate = event.predicate.term.value;
    if (predicate === rdf.first) this.#first.add(event);
    else if (predicate === rdf.rest) this.#rest.add(event);
    else throw new TypeError("Expected an RDF list link");
    // XML may move the value to a rule receiver. The original named
    // subject still has a physical list link for terminator validation.
    if (authoredOwner !== event.subject)
      (this.#redirectedLinkOwners ??= new Set()).add(authoredOwner);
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

  async readChain(head, decode) {
    const { configuration, diagnostics, execution, limits } = this.#input;
    const path = new Set(),
      properties = [];
    let cell = head;
    while (!(
      cell.term.termType === "NamedNode" && cell.term.value === rdf.nil
    )) {
      const pause = execution.cooperate();
      if (pause) await pause;
      if (cell.term.termType !== "BlankNode") {
        recoverListTerminator(
          cell.term,
          properties.length > 0,
          !this.#redirectedLinkOwners?.has(cell) &&
            !this.#first.count(cell) &&
            !this.#rest.count(cell),
          configuration,
          diagnostics,
        );
        break;
      }
      if (path.has(cell)) throw new OWLSyntaxError("Cyclic RDF list");
      path.add(cell);
      limits.checkRdfListLength(configuration, path.size);
      const item = this.#first.single(cell, rdf.first);
      const next = this.#rest.single(cell, rdf.rest);
      limits.checkExpressionDepth(configuration, 1);
      if (
        item.term.termType !== "NamedNode" &&
        item.term.termType !== "BlankNode"
      )
        throw new OWLSyntaxError(
          "Invalid RDF term for an object property expression",
        );
      properties.push(decode(item));
      cell = next;
    }
    limits.requireListArity(properties, 2, owl.propertyChainAxiom);
    return properties;
  }
}
