import { ResourceLimitError } from "../../io/errors.js";
import { OWLObjectKind } from "../../model/kinds.js";
import {
  nativeStructuralMethods,
  OWLStructuralObject,
  StructuralSet,
  usesNativeStructuralKeys,
} from "../../model/structural.js";
import { StructuralHashTable } from "../collections/structuralHashTable.js";
import { isNativeStructuralValue } from "../collections/structuralProjection.js";

const prototype = OWLStructuralObject.prototype;
const stripGetter = Object.getOwnPropertyDescriptor(
  prototype,
  "getAxiomWithoutAnnotations",
)?.get;

function nativeProjection(axiom) {
  return (
    isNativeStructuralValue(axiom) &&
    usesNativeStructuralKeys() &&
    Object.getOwnPropertyDescriptor(prototype, "toStructuralTuple")?.value ===
      nativeStructuralMethods.toStructuralTuple &&
    Object.getOwnPropertyDescriptor(prototype, "getAxiomWithoutAnnotations")
      ?.get === stripGetter
  );
}

// Only these axiom bodies consist of the kind and a single normalized set.
// The native projection proof covers its immutable operands and annotations.
function singletonOperand(axiom) {
  if (!nativeProjection(axiom)) return;
  let members;
  switch (axiom.kind) {
    case OWLObjectKind.EQUIVALENT_CLASSES_AXIOM:
      members = axiom.classExpressions;
      break;
    case OWLObjectKind.EQUIVALENT_OBJECT_PROPERTIES_AXIOM:
    case OWLObjectKind.EQUIVALENT_DATA_PROPERTIES_AXIOM:
      members = axiom.properties;
      break;
    default:
      return;
  }
  if (members.length === 1) return members[0];
}

/** One attempt's settled output and the additions of at most one redispatch. */
export class JavaRdfAxiomAdmission {
  #sink;
  #limit;
  #removed = new StructuralSet();
  #pending;
  #last;
  #lastBase;
  #additions = 0;
  #nativeSingletons;
  #singletons;
  #relations;

  constructor(sink, limit, nativeSingletons = false) {
    this.#sink = sink;
    this.#limit = limit;
    this.#nativeSingletons = nativeSingletons;
  }

  get hasAddition() {
    return this.#last !== undefined;
  }

  get additions() {
    return this.#additions;
  }

  // The reader supplies exact tuple IDs after visiting both operands. Only
  // constructed axioms can represent additions. A stripped copy may lack
  // source arity and is used exclusively as a membership/removal key.
  async prepareRelation(axiom, identify) {
    if (!nativeProjection(axiom)) return;
    const relations = (this.#relations ??= {
      full: new Map(),
      bodies: new Map(),
      occurrences: new WeakMap(),
    });
    const id = await identify(axiom);
    let record = relations.full.get(id);
    if (!record) {
      if (!nativeProjection(axiom)) return;
      const bare = axiom.annotations.length
        ? axiom.getAxiomWithoutAnnotations()
        : axiom;
      const body = bare === axiom ? id : await identify(bare);
      if (!relations.bodies.has(body)) relations.bodies.set(body, bare);
      record = { axiom, base: relations.bodies.get(body) };
      relations.full.set(id, record);
    }
    relations.occurrences.set(axiom, record);
  }

  releaseRelations() {
    this.#relations = undefined;
  }

  #representative(axiom) {
    const record = this.#relations?.occurrences.get(axiom);
    return record && nativeProjection(axiom) ? record : undefined;
  }

  withholdAnnotation() {
    // Annotation output is off for the entire attempt. This still supersedes
    // the previous addition, but no corresponding published base can exist.
    this.#last = null;
    this.#lastBase = undefined;
    if (this.#pending) this.#checkReplacement();
  }

  #family(axiom, record = false) {
    if (!this.#nativeSingletons || (!record && !this.#singletons)) return;
    const operand = singletonOperand(axiom);
    if (!operand) return;
    let family = this.#singletons?.get(operand);
    if (family?.kind === axiom.kind) return family;
    if (record) {
      family = { kind: axiom.kind, publishedBare: false };
      (this.#singletons ??= new WeakMap()).set(operand, family);
      return family;
    }
  }

  #skipInsertion(axiom) {
    const family = this.#family(axiom);
    if (!family) return false;
    // Publication is history, not proof of current membership. Even if an
    // equal, separately allocated operand removed this base, that structural
    // removal is permanent. Neither case permits another bare insertion.
    return axiom.annotations.length
      ? family.variants?.idOfCapturedKey(axiom.annotations) >= 0
      : family.removedBase !== undefined || family.publishedBare;
  }

  #publish(axiom) {
    if (!this.#sink.add(axiom)) return;
    const family = this.#family(axiom, true);
    if (!family) return;
    if (!axiom.annotations.length) {
      family.publishedBare = true;
    } else {
      // The normalized array is itself a native tuple. Hash and compare only
      // its entries, even if a fresh annotation was constructed on each visit.
      const { annotations } = axiom;
      (family.variants ??= new StructuralHashTable()).addPrepared(
        annotations,
        annotations,
      );
    }
  }

  add(axiom) {
    this.#last = axiom;
    this.#lastBase = undefined;
    axiom = this.#representative(axiom)?.axiom ?? axiom;
    if (
      !this.#skipInsertion(axiom) &&
      !this.#sink.has(axiom) &&
      !this.#removed.has(axiom)
    ) {
      if (this.#pending) this.#pending.add(axiom);
      else {
        this.#check(this.#sink.size + 1);
        this.#publish(axiom);
      }
    }
    // Even a duplicate can supersede an annotated last addition.
    if (this.#pending) this.#checkReplacement();
    this.#additions++;
  }

  beginReplacement() {
    this.#pending = new StructuralSet();
  }

  #check(count) {
    if (count > this.#limit) {
      throw new ResourceLimitError("The ontology axiom limit was exceeded", {
        limit: this.#limit,
        resource: "maxAxioms",
      });
    }
  }

  #replacementBase() {
    const last = this.#last;
    if (!last?.annotations.length) return;
    if (!nativeProjection(last)) return last.getAxiomWithoutAnnotations();
    // Empty redispatch retains the actual last addition. A native stripped
    // key is immutable for that lifetime, while its membership may change.
    return (this.#lastBase ??=
      this.#representative(last)?.base ??
      this.#family(last)?.removedBase ??
      last.getAxiomWithoutAnnotations());
  }

  #checkReplacement() {
    // Only the current last addition can justify a credit, even when it
    // belongs to a different family or predates the current redispatch.
    const base = this.#replacementBase();
    let count = this.#sink.size + this.#pending.size;
    // Only a live base earns credit, never its identity-local history.
    if (base && (this.#sink.has(base) || this.#pending.has(base))) count--;
    this.#check(count);
    return base;
  }

  settleReplacement() {
    const base = this.#checkReplacement();
    if (base) {
      // Remember the removal even if the corresponding base arrives later.
      this.#removed.add(base);
      this.#sink.delete(base);
      const family = this.#family(base, true);
      if (family) family.removedBase = base;
    }
    for (const axiom of this.#pending)
      if (!this.#removed.has(axiom)) this.#publish(axiom);
    this.#pending = undefined;
  }
}
