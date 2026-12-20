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

// Only these axiom bodies consist of the kind and a single normalized set.
// The native projection proof covers its immutable operands and annotations.
function singletonOperand(axiom) {
  if (!isNativeStructuralValue(axiom)) return;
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
  if (
    members.length === 1 &&
    usesNativeStructuralKeys() &&
    Object.getOwnPropertyDescriptor(prototype, "toStructuralTuple")?.value ===
      nativeStructuralMethods.toStructuralTuple &&
    Object.getOwnPropertyDescriptor(prototype, "getAxiomWithoutAnnotations")
      ?.get === stripGetter
  )
    return members[0];
}

/** One attempt's settled output and the additions of at most one redispatch. */
export class JavaRdfAxiomAdmission {
  #sink;
  #limit;
  #removed = new StructuralSet();
  #pending;
  #last;
  #additions = 0;
  #nativeSingletons;
  #singletons;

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

  withholdAnnotation() {
    // Annotation output is off for the entire attempt. This still supersedes
    // the previous addition, but no corresponding published base can exist.
    this.#last = null;
    if (this.#pending) this.#checkReplacement();
  }

  #family(axiom, record = false) {
    if (!this.#nativeSingletons || (!record && !this.#singletons)) return;
    const operand = singletonOperand(axiom);
    if (!operand) return;
    let family = this.#singletons?.get(operand);
    if (family?.kind === axiom.kind) return family;
    if (record) {
      family = { kind: axiom.kind, publishedBare: false, removed: false };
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
      : family.removed || family.publishedBare;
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

  #checkReplacement() {
    // Only the current last addition can justify a credit, even when it
    // belongs to a different family or predates the current redispatch.
    const base =
      this.#last?.annotations.length && !this.#family(this.#last)?.removed
        ? this.#last.getAxiomWithoutAnnotations()
        : undefined;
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
      if (family) family.removed = true;
    }
    for (const axiom of this.#pending)
      if (!this.#removed.has(axiom)) this.#publish(axiom);
    this.#pending = undefined;
  }
}
