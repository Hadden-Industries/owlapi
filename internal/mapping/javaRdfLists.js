import { OWLSyntaxError } from "../../io/errors.js";
import { OWLObjectKind } from "../../model/kinds.js";
import { usesNativeStructuralKeys } from "../../model/structural.js";
import { isNativeStructuralValue } from "../collections/structuralProjection.js";
import { documentBlankNodeName } from "../rdfjs/dataModel.js";
import { termToId } from "../rdfjs/datasetCore.js";
import {
  OWL_VOCABULARY as owl,
  RDF_VOCABULARY as rdf,
} from "../rdfjs/vocabulary.js";

// Only a completed acquisition can own a projection. The caller first
// validates this use's physical links, effects, depth and requested kind.
export function listProjection(list, operation, native) {
  if (!list || !native || !usesNativeStructuralKeys()) return;
  const projections = (list.projections ??= new Map());
  if (!projections.has(operation)) projections.set(operation, {});
  return projections.get(operation);
}

// A chain, key or disjoint union also depends on its typed owner ID. The
// other n-ary operations depend exclusively on the selected typed members.
export function projectListAxiom(projection, owner, annotations, construct) {
  const prior =
    owner !== undefined ? projection?.owners?.get(owner) : projection?.bare;
  if (prior)
    return annotations.length ? prior.getAnnotatedAxiom(annotations) : prior;
  const axiom = construct(annotations);
  if (projection && isNativeStructuralValue(axiom)) {
    const bare = axiom.getAxiomWithoutAnnotations();
    if (owner !== undefined) (projection.owners ??= new Map()).set(owner, bare);
    else projection.bare = bare;
    projection.publish?.();
  }
  return axiom;
}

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
    } else {
      // Reinsertion restores the live slot, never erases a physical conflict.
      link.consumed = false;
      if (link.identity !== identity)
        (link.others ??= new Map()).set(identity, object);
    }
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
    if (!link || link.consumed) return;
    if (consume) link.consumed = true;
    return link.object;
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
 * Physical validation reads the intact links. Translation consumes live
 * resource links while retaining a literal first value.
 */
export class JavaRdfLists {
  #first = new Links();
  #rest = new Links();
  #admittedCells = new Map();
  #cellHeads = new WeakMap();
  #activeHeads = new Set();
  #translatedKinds = new WeakMap();
  #translated = new Map();
  #reuse;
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

  // Matching must neither consume links nor raise an acquisition error.
  hasSingleLinks(cell) {
    return this.#first.count(cell) === 1 && this.#rest.count(cell) === 1;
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

  sharedList(head) {
    return this.#translated.get(head);
  }

  onReuse(reuse) {
    this.#reuse = reuse;
  }

  typedAs(head, kind) {
    return this.#translatedKinds.get(head) === kind;
  }

  recordListKind(head, kind) {
    this.#translatedKinds.set(head, kind);
  }

  /** Scoped readers share the physical head, with authored-use checks where required. */
  claimListCell(cell, head, authoredOwner) {
    let claim = this.#cellHeads.get(cell);
    if (!claim) this.#cellHeads.set(cell, (claim = { head }));
    if (
      claim.head !== head ||
      (authoredOwner !== undefined &&
        claim.authoredOwner !== undefined &&
        claim.authoredOwner !== authoredOwner)
    )
      throw new OWLSyntaxError(
        "Shared or crossed RDF list tails are not allowed",
      );
    if (authoredOwner !== undefined) claim.authoredOwner = authoredOwner;
  }

  beginList(head) {
    if (this.#activeHeads.has(head))
      throw new OWLSyntaxError("Cyclic RDF list acquisition");
    this.#activeHeads.add(head);
    return () => this.#activeHeads.delete(head);
  }

  rememberList(head, result) {
    // Sharing follows the actual parser route, independent of the selected
    // callback IRI. A native generated cell has no reusable source label.
    if (
      head.term.termType === "BlankNode" &&
      (this.#input.rioTurtle ||
        this.#input.read.javaEventSource === "iteration" ||
        !documentBlankNodeName(head.term)?.generated)
    )
      this.#translated.set(head, result);
    return result;
  }

  async readList(head, decode, authoredHead = head.term, typed) {
    const shared = this.sharedList(head);
    if (shared) {
      const pending = this.#reuse?.(shared);
      if (pending) await pending;
      return shared;
    }
    const release = this.beginList(head);
    try {
      const result = await this.#readUnsharedList(
        head,
        decode,
        authoredHead,
        typed,
      );
      return this.rememberList(head, result);
    } finally {
      release();
    }
  }

  async #readUnsharedList(head, decode, authoredHead, typed) {
    const { configuration, diagnostics, execution, limits } = this.#input;
    const path = new Set(),
      members = [];
    let cell = head;
    let authored = authoredHead;
    let firstOmittedLiteral;
    while (!(authored.termType === "NamedNode" && authored.value === rdf.nil)) {
      const pause = execution.cooperate();
      if (pause) await pause;
      if (cell.term.termType !== "BlankNode") {
        const sink = typed ? typed.diagnostics() : diagnostics;
        recoverListTerminator(
          authored,
          path.size > 0,
          !(typed
            ? typed.hasNamedLinks(authored.value)
            : this.hasNamedLinks(authored.value)),
          configuration,
          sink,
          configuration.collectWarnings && sink !== undefined,
        );
        break;
      }
      if (path.has(cell)) throw new OWLSyntaxError("Cyclic RDF list");
      path.add(cell);
      this.claimListCell(cell, head);
      limits.checkRdfListLength(configuration, path.size);
      typed?.visitCell(cell);
      requireSingleTriple(rdf.first, this.#first.count(cell));
      const next = this.#rest.single(cell, rdf.rest);
      const item = this.firstResource(cell, true) ?? this.firstLiteral(cell);
      if (item) {
        const member = await decode(item);
        if (member !== undefined) members.push(member);
        else if (item.term.termType === "Literal")
          firstOmittedLiteral ??= {
            cell,
            position: path.size,
            preceding: members.length,
          };
      }
      // Nested translation can itself take the rest link. Never reconnect
      // a consumed tail from the immutable validation index.
      cell = this.restResource(cell, true) ?? this.restLiteral(cell);
      if (!cell) break;
      authored = next.authoredObject ?? cell.term;
    }
    return { members, physicalCount: path.size, firstOmittedLiteral };
  }

  async readChain(head, decode, authoredHead = head.term, legacy = false) {
    const { configuration, execution, limits } = this.#input;
    const shared = this.sharedList(head);
    const result = await this.readList(
      head,
      (item) => {
        if (legacy && item.term.termType === "Literal") return;
        limits.checkExpressionDepth(configuration, 1);
        if (
          item.term.termType !== "NamedNode" &&
          item.term.termType !== "BlankNode"
        )
          throw new OWLSyntaxError(
            "Invalid RDF term for an object property expression",
          );
        return decode(item);
      },
      authoredHead,
    );
    const { members: properties, firstOmittedLiteral } = result;
    const mode = legacy ? "legacyChain" : "modernChain";
    if (shared && shared[mode]) {
      limits.checkExpressionDepth(configuration, shared[mode].depth);
      limits.requireListArity(properties, 2, owl.propertyChainAxiom);
      return properties;
    }
    let depth = 1;
    let immutable = true;
    if (shared) {
      // Another translator may have populated this head at a different
      // depth. Check the actual results without retyping the RDF members.
      const omittedAt = !legacy ? firstOmittedLiteral?.preceding : undefined;
      let checked = 0;
      for (const property of properties) {
        immutable &&= isNativeStructuralValue(property);
        const pause = execution.cooperate();
        if (pause) await pause;
        limits.checkExpressionDepth(configuration, 1);
        if (omittedAt === checked++)
          throw new OWLSyntaxError(
            "Invalid RDF term for an object property expression",
          );
        if (property.kind === OWLObjectKind.OBJECT_INVERSE_OF) {
          depth = 2;
          limits.checkExpressionDepth(configuration, 2);
        } else if (property.kind !== OWLObjectKind.OBJECT_PROPERTY)
          throw new OWLSyntaxError(
            "Invalid shared RDF list for an object property chain",
          );
      }
      if (omittedAt === checked) {
        limits.checkExpressionDepth(configuration, 1);
        throw new OWLSyntaxError(
          "Invalid RDF term for an object property expression",
        );
      }
    }
    limits.requireListArity(properties, 2, owl.propertyChainAxiom);
    // The configuration is fixed for this attempt. Each borrowing mode
    // proves its own ordered member and omission checks on first reuse.
    if (shared && immutable) shared[mode] = { depth };
    return properties;
  }
}
