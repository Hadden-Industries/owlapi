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

function repairCandidate(axiom) {
  return (
    axiom.kind === OWLObjectKind.ANNOTATION_PROPERTY_RANGE_AXIOM ||
    (axiom.kind === OWLObjectKind.ANNOTATION_ASSERTION_AXIOM &&
      axiom.value.kind === OWLObjectKind.LITERAL)
  );
}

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

// Ordinary assertions with fixed fields have no nested source arity to
// preserve. The structural sink already checks their full typed values,
// including literal spelling and anonymous scope. Redispatch still prepares
// representatives for its own replacement and removal history.
function flatAssertion(axiom) {
  if (!isNativeStructuralValue(axiom) || axiom.annotations.length) return false;
  switch (axiom.kind) {
    case OWLObjectKind.CLASS_ASSERTION_AXIOM:
      return axiom.classExpression.kind === OWLObjectKind.CLASS;
    case OWLObjectKind.OBJECT_PROPERTY_ASSERTION_AXIOM:
      return axiom.property.kind === OWLObjectKind.OBJECT_PROPERTY;
    case OWLObjectKind.DATA_PROPERTY_ASSERTION_AXIOM:
    case OWLObjectKind.ANNOTATION_ASSERTION_AXIOM:
      return true;
    default:
      return false;
  }
}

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
  if (members.length === 1 && nativeProjection(axiom)) return members[0];
}

/** One attempt's settled output and the additions of at most one redispatch. */
export class JavaRdfAxiomAdmission {
  #sink;
  #hasRepairCandidate = false;
  #limit;
  #removed = new StructuralSet();
  #pending;
  #last;
  #lastBase;
  #additions = 0;
  #nativeSingletons;
  #singletons;
  #relations;
  #execution;

  constructor(sink, limit, nativeSingletons = false, execution) {
    this.#sink = sink;
    this.#limit = limit;
    this.#nativeSingletons = nativeSingletons;
    this.#execution = execution;
  }

  get hasAddition() {
    return this.#last !== undefined;
  }

  get additions() {
    return this.#additions;
  }

  // A logical ID selects a stable search key, never a membership verdict.
  // Only a construction ID can select a value to publish with source arity.
  #lookupKey(logical, initial) {
    const keys = this.#relations.keys;
    if (!keys.has(logical)) keys.set(logical, { value: initial });
    return keys.get(logical);
  }

  async prepareRelation(axiom, identify) {
    if (!this.#pending && flatAssertion(axiom)) return;
    if (!nativeProjection(axiom)) return;
    const relations = (this.#relations ??= {
      constructions: new Map(),
      keys: new Map(),
      occurrences: new WeakMap(),
    });
    const { logical, construction } = await identify(axiom);
    let record = relations.constructions.get(construction);
    if (!record) {
      if (!nativeProjection(axiom)) return;
      const bare = axiom.annotations.length
        ? axiom.getAxiomWithoutAnnotations()
        : axiom;
      const body = bare === axiom ? logical : (await identify(bare)).logical;
      record = {
        axiom,
        full: this.#lookupKey(logical, axiom),
        base: this.#lookupKey(body, bare),
      };
      relations.constructions.set(construction, record);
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
    return this.#admit(this.#count().size, () => {
      this.#last = null;
      this.#lastBase = undefined;
    });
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
    if (repairCandidate(axiom)) this.#hasRepairCandidate = true;
    const record = this.#representative(axiom);
    if (record) record.full.value = axiom;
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
    const record = this.#representative(axiom);
    const key = record?.full.value ?? axiom;
    const insert =
      !this.#skipInsertion(key) &&
      !this.#sink.has(key) &&
      !this.#removed.has(key) &&
      !this.#pending?.has(key);
    const base = this.#pending && this.#replacementBase(axiom);
    return this.#admit(this.#count(base).size + Number(insert), () => {
      if (insert) {
        const candidate = record?.axiom ?? axiom;
        if (this.#pending) {
          this.#pending.add(candidate);
          if (record) record.full.value = candidate;
        } else this.#publish(candidate);
      }
      // Even a duplicate can supersede an annotated last addition.
      this.#last = axiom;
      this.#lastBase = base;
      this.#additions++;
    });
  }

  beginReplacement() {
    this.#pending = new StructuralSet();
  }

  // Only final local survivors can establish a unique declaration. In
  // particular two differently annotated declarations remain distinct.
  async repairPropertyUses(factory, externalProperties) {
    if (!this.#hasRepairCandidate) return;
    const declarations = new Map(),
      candidates = [];
    for (const axiom of this.#sink) {
      const turn = this.#execution.cooperate();
      if (turn) await turn;
      if (axiom.kind === OWLObjectKind.DECLARATION_AXIOM) {
        const iri = axiom.entity.iri.value;
        declarations.set(iri, declarations.has(iri) ? undefined : axiom.entity);
      } else if (repairCandidate(axiom)) candidates.push(axiom);
    }
    for (const axiom of candidates) {
      const turn = this.#execution.cooperate();
      if (turn) await turn;
      const iri = axiom.property.iri.value;
      const property = declarations.get(iri);
      if (!property || externalProperties?.has(iri)) continue;
      const data = property.kind === OWLObjectKind.DATA_PROPERTY;
      if (!data && property.kind !== OWLObjectKind.OBJECT_PROPERTY) continue;
      let replacement;
      if (axiom.kind === OWLObjectKind.ANNOTATION_PROPERTY_RANGE_AXIOM) {
        const range = await this.#execution.afterFactoryCall(
          data
            ? factory.getOWLDatatype(axiom.range)
            : factory.getOWLClass(axiom.range),
        );
        replacement = data
          ? factory.getOWLDataPropertyRangeAxiom(
              property,
              range,
              axiom.annotations,
            )
          : factory.getOWLObjectPropertyRangeAxiom(
              property,
              range,
              axiom.annotations,
            );
      } else {
        if (!data) continue;
        const subject =
          axiom.subject.kind === OWLObjectKind.IRI
            ? await this.#execution.afterFactoryCall(
                factory.getOWLNamedIndividual(axiom.subject),
              )
            : axiom.subject;
        replacement = factory.getOWLDataPropertyAssertionAxiom(
          property,
          subject,
          axiom.value,
          axiom.annotations,
        );
      }
      await this.#execution.afterFactoryCall(replacement);
      // Remove before insertion so the structural sink can coalesce a
      // duplicate without transiently charging an additional survivor.
      this.#sink.delete(axiom);
      this.#sink.add(replacement);
    }
  }

  // Structural probes can themselves consume a complete host turn. The
  // attempt owns the sink exclusively and waits here before any next visit.
  #admit(count, commit) {
    const turn = this.#execution?.cooperateBatch();
    if (turn) return turn.then(() => this.#commit(count, commit));
    this.#commit(count, commit);
  }

  #commit(count, commit) {
    if (count > this.#limit) {
      throw new ResourceLimitError("The ontology axiom limit was exceeded", {
        limit: this.#limit,
        resource: "maxAxioms",
      });
    }
    commit();
  }

  #replacementBase(last) {
    if (!last?.annotations.length) return;
    if (!nativeProjection(last)) return last.getAxiomWithoutAnnotations();
    // Empty redispatch retains the actual last addition. A native stripped
    // key is immutable for that lifetime, while its membership may change.
    return (
      (last === this.#last ? this.#lastBase : undefined) ??
      this.#representative(last)?.base.value ??
      this.#family(last)?.removedBase ??
      last.getAxiomWithoutAnnotations()
    );
  }

  #count(base) {
    // Only the current last addition can justify a credit, even when it
    // belongs to a different family or predates the current redispatch.
    let size = this.#sink.size + (this.#pending?.size ?? 0);
    // Only a live base earns credit, never its identity-local history.
    const stagedBase = base && this.#pending.has(base);
    if (base && (stagedBase || this.#sink.has(base))) size--;
    return { size, stagedBase };
  }

  settleReplacement() {
    const base = this.#replacementBase(this.#last);
    // Staged entries already exclude previous removals. Only the current
    // bare body can displace an entry in this redispatch.
    let survivors = this.#pending;
    const { size, stagedBase } = this.#count(base);
    if (stagedBase) {
      const excluded = new StructuralSet([base]);
      survivors = [...this.#pending].filter((value) => !excluded.has(value));
    }
    return this.#admit(size, () => {
      if (base) {
        // Remember the removal even if the corresponding base arrives later.
        this.#lastBase = base;
        this.#removed.add(base);
        this.#sink.delete(base);
        const family = this.#family(base, true);
        if (family) family.removedBase = base;
      }
      for (const axiom of survivors) this.#publish(axiom);
      this.#pending = undefined;
    });
  }
}
