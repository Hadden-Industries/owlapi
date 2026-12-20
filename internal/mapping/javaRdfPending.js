import { termToId } from "../rdfjs/datasetCore.js";
import {
  OWL_VOCABULARY as owl,
  RDF_NAMESPACE,
  SWRL_VOCABULARY as swrl,
} from "../rdfjs/vocabulary.js";
import { JavaRdfOrder } from "./javaRdfOrder.js";

const slots = new Set([
  owl.onProperty,
  owl.someValuesFrom,
  owl.allValuesFrom,
  owl.onClass,
  owl.onDataRange,
]);
const literalOperands = new Set([
  owl.hasSelf,
  owl.cardinality,
  owl.minCardinality,
  owl.maxCardinality,
  owl.qualifiedCardinality,
  owl.minQualifiedCardinality,
  owl.maxQualifiedCardinality,
]);

// Only these predicates have an operand selection policy. Other graph
// reads retain their own multiplicity, including physical list links.
export function isRestrictionOperand(predicate) {
  return (
    slots.has(predicate) ||
    predicate === owl.hasValue ||
    literalOperands.has(predicate)
  );
}

export const isRestrictionSlot = (predicate) => slots.has(predicate);

const scopedListHeads = new Set([
  swrl.body,
  swrl.head,
  owl.intersectionOf,
  owl.unionOf,
  owl.disjointUnionOf,
  owl.oneOf,
  owl.hasKey,
  owl.onProperties,
  owl.withRestrictions,
  owl.members,
  owl.distinctMembers,
]);
export const isScopedListHead = (predicate) => scopedListHeads.has(predicate);

const hasPhysicalCardinality = (predicate) =>
  isScopedListHead(predicate) ||
  predicate === owl.annotatedSource ||
  predicate === RDF_NAMESPACE + "subject" ||
  predicate === owl.sourceIndividual;

// Keep one event inline. Only a multivalued predicate needs an ordered map.
// Reuse its cursor for repeated first-value consumption to avoid rescanning
// a deleted prefix. A deleted and reinserted key moves to the end.
class PendingValues {
  first;
  rest;
  #cursor;

  add(event) {
    if (!this.first) return (this.first = event);
    if (this.first.object === event.object) return this.first;
    const rest = (this.rest ??= new Map());
    const prior = rest.get(event.object);
    if (prior) return prior;
    rest.set(event.object, event);
    return event;
  }

  remove(event) {
    if (event !== this.first) {
      this.rest.delete(event.object);
    } else if (this.rest) {
      this.#cursor ??= this.rest.values();
      this.first = this.#cursor.next().value;
      this.rest.delete(this.first.object);
    } else {
      this.first = undefined;
    }
    if (!this.rest?.size) {
      this.rest = undefined;
      this.#cursor = undefined;
    }
  }
}

const createValues = () => new PendingValues();

/**
 * Pending statements for one Java-compatible reconstruction. All keys are
 * interned within this document and events are already normalized. Reads
 * return the admitted event, including source position and physical row.
 */
export class JavaRdfPending {
  #resources;
  #literals;
  #slots = new Map();
  #physicalHeads;
  #identityDependent = false;
  #createOrder;
  #check;

  constructor({ check } = {}) {
    this.#check = check;
    this.#createOrder = () => new JavaRdfOrder({ check });
    this.#resources = this.#createOrder();
    this.#literals = this.#createOrder();
  }

  get resourceCapacity() {
    return this.#resources?.capacity ?? 0;
  }

  get resourceSize() {
    return this.#resources?.size ?? 0;
  }

  /** An identity tie in any ordered map survives pruning of that child. */
  get identityDependent() {
    return this.#identityDependent;
  }

  /** Repeated events still perform both Java insert-or-find calls. A
   * cooperative caller waits for any growth turn before the next operation.
   * The returned event (direct or promised) is the original on a hit. */
  add(event, execution) {
    const { subject, predicate, object } = event;
    const literal = object.term.termType === "Literal";
    if (!literal && slots.has(predicate.term.value)) {
      let owners = this.#slots.get(predicate);
      if (!owners) this.#slots.set(predicate, (owners = new Map()));
      owners.set(subject, event);
      return event;
    }
    const root = literal ? this.#literals : this.#resources;
    const predicates = root.ensure(
      subject,
      subject.spread,
      this.#createOrder,
      execution,
    );
    if (predicates instanceof Promise)
      return predicates.then((child) =>
        this.#predicate(root, child, event, execution),
      );
    return this.#predicate(root, predicates, event, execution);
  }

  #predicate(root, predicates, event, execution) {
    const { predicate } = event;
    const values = predicates.ensure(
      predicate,
      predicate.spread,
      createValues,
      execution,
    );
    if (values instanceof Promise)
      return values.then((leaf) => this.#accept(root, predicates, leaf, event));
    return this.#accept(root, predicates, values, event);
  }

  #accept(root, predicates, values, event) {
    if (root.identityDependent || predicates.identityDependent)
      this.#identityDependent = true;
    const admitted = values.add(event);
    if (
      admitted !== event &&
      hasPhysicalCardinality(event.predicate.term.value) &&
      !admitted.quad.object.equals(event.quad.object)
    ) {
      // Canonical pending membership stays the same. These validation
      // fields still count each distinct authored RDF object.
      const groups = (this.#physicalHeads ??= new WeakMap());
      let group = groups.get(values);
      if (!group)
        groups.set(values, (group = { count: 0, byEvent: new Map() }));
      let extra = group.byEvent.get(admitted);
      if (!extra) group.byEvent.set(admitted, (extra = new Map()));
      const key = termToId(event.quad.object);
      if (!extra.has(key)) {
        extra.set(key, event);
        group.count++;
      }
    }
    return admitted;
  }

  /** For slots even an exact request addresses the current subject value. */
  exact(subject, predicate, object, consume = false) {
    return this.#read(
      subject,
      predicate,
      object,
      object.term.termType === "Literal",
      consume,
    );
  }

  firstResource(subject, predicate, consume = false) {
    return this.#read(subject, predicate, undefined, false, consume);
  }

  firstLiteral(subject, predicate, consume = false) {
    return this.#read(subject, predicate, undefined, true, consume);
  }

  // An ordinary rule side can have entries in both roots. Read its full
  // cardinality before taking any value, without copying a wide bucket.
  ordinaryCount(subject, predicate) {
    return (
      this.resourceCount(subject, predicate) +
      this.literalCount(subject, predicate)
    );
  }

  resourceCount(subject, predicate) {
    return this.#leafCount(this.#resources.get(subject)?.get(predicate));
  }

  literalCount(subject, predicate) {
    return this.#leafCount(this.#literals.get(subject)?.get(predicate));
  }

  selectedResourceCount(event) {
    const leaf = this.#resources.get(event.subject)?.get(event.predicate);
    const live =
      leaf?.first?.object === event.object
        ? leaf.first
        : leaf?.rest?.get(event.object);
    return live === event
      ? 1 + (this.#physicalHeads?.get(leaf)?.byEvent.get(event)?.size ?? 0)
      : 0;
  }

  #leafCount(leaf) {
    return leaf?.first
      ? 1 +
          (leaf.rest?.size ?? 0) +
          (this.#physicalHeads?.get(leaf)?.count ?? 0)
      : 0;
  }

  *slotValues(subject) {
    for (const owners of this.#slots.values()) {
      const event = owners.get(subject);
      if (event) yield event;
    }
  }

  *ordinaryPredicates(subject, literal, interval, selected) {
    const predicates = (literal ? this.#literals : this.#resources).get(
      subject,
    );
    if (!predicates) return;
    if (selected) yield* predicates.selectedKeys(selected, interval);
    else for (const entry of predicates.entries(interval)) yield entry?.[0];
  }

  restrictionOperand(subject, predicate) {
    if (slots.has(predicate.term.value))
      return this.firstResource(subject, predicate);
    if (predicate.term.value === owl.hasValue) {
      // The resource-valued matcher precedes its data counterpart.
      const resource = this.firstResource(subject, predicate);
      if (resource) return resource;
    }
    return this.firstLiteral(subject, predicate);
  }

  // undefined denotes no typed occurrence and null denotes multiple.
  constructorOccurrence(subject, predicate, kind) {
    if (kind === "restriction")
      return this.restrictionOperand(subject, predicate);
    const root = kind === "literal" ? this.#literals : this.#resources;
    const leaf = root.get(subject)?.get(predicate);
    return this.#leafCount(leaf) > 1 ? null : leaf?.first;
  }

  *constructorValues(subject, predicate, kind) {
    const literal = kind === "literal";
    if (!predicate) {
      if (literal) yield* this.literals(0, subject);
      else {
        yield* this.slotValues(subject);
        yield* this.resources(0, subject);
      }
      return;
    }
    if (kind === "restriction") {
      const selected = this.restrictionOperand(subject, predicate);
      if (selected) yield selected;
      return;
    }
    const root = literal ? this.#literals : this.#resources;
    const leaf = root.get(subject)?.get(predicate);
    if (!leaf?.first) return;
    const physical = this.#physicalHeads?.get(leaf)?.byEvent;
    yield leaf.first;
    const firstExtras = physical?.get(leaf.first);
    if (firstExtras) yield* firstExtras.values();
    if (leaf.rest)
      for (const event of leaf.rest.values()) {
        yield event;
        const extra = physical?.get(event);
        if (extra) yield* extra.values();
      }
  }

  #read(subject, predicate, object, literal, consume) {
    if (!literal && slots.has(predicate.term.value)) {
      const owners = this.#slots.get(predicate);
      const event = owners?.get(subject);
      if (consume && event) owners.delete(subject);
      return event;
    }
    const root = literal ? this.#literals : this.#resources;
    const predicates = root.get(subject);
    const values = predicates?.get(predicate);
    if (!values) return undefined;
    const event =
      !object || values.first.object === object
        ? values.first
        : values.rest?.get(object);
    if (!consume || !event) return event;
    const physical = this.#physicalHeads?.get(values);
    const extra = physical?.byEvent.get(event);
    if (extra) {
      physical.count -= extra.size;
      physical.byEvent.delete(event);
      if (!physical.count) this.#physicalHeads.delete(values);
    }
    values.remove(event);
    if (!values.first) {
      predicates.delete(predicate);
      // Only a first-literal removal leaves an empty subject available to
      // an existing snapshot. An exact miss above must not prune it later.
      if (!predicates.size && (!literal || object)) root.delete(subject);
    }
    return event;
  }

  resources(interval = 0, subject) {
    return this.#visit(this.#resources, interval, subject);
  }

  literals(interval = 0, subject) {
    return this.#visit(this.#literals, interval, subject);
  }

  // Snapshot at pass entry (first advance), then at each child visit. Keep
  // the copied children themselves so replacements cannot enter this pass.
  // Undefined checkpoints permit a host turn, never a dispatch or mutation.
  *#visit(root, interval, subject) {
    const stride = interval || 512;
    let remaining = stride;
    const checkpoint = () => {
      if (--remaining) return false;
      remaining = stride;
      this.#check?.();
      return interval > 0;
    };
    this.#check?.();
    const subjects = [];
    if (subject) {
      const child = root.get(subject);
      if (child) subjects.push(child);
    } else
      for (const entry of root.entries(interval)) {
        if (entry === undefined) yield undefined;
        else {
          subjects.push(entry[1]);
          if (checkpoint()) yield undefined;
        }
      }
    const predicates = [],
      values = [];
    for (const child of subjects) {
      if (checkpoint()) yield undefined;
      if (!child.size) continue;
      for (const entry of child.entries(interval)) {
        if (entry === undefined) yield undefined;
        else {
          predicates.push(entry[1]);
          if (checkpoint()) yield undefined;
        }
      }
      for (const leaf of predicates) {
        if (checkpoint()) yield undefined;
        if (!leaf.first) continue;
        if (!leaf.rest) {
          yield leaf.first;
          continue;
        }
        values.push(leaf.first);
        for (const event of leaf.rest.values()) {
          values.push(event);
          if (checkpoint()) yield undefined;
        }
        for (const event of values) {
          if (checkpoint()) yield undefined;
          yield event;
        }
        values.length = 0;
      }
      predicates.length = 0;
    }
  }

  /** Discard this document's stores after closing any active pass iterators. */
  release() {
    this.#resources = this.#literals = this.#slots = undefined;
    this.#physicalHeads = undefined;
    this.#check = this.#createOrder = undefined;
  }
}
