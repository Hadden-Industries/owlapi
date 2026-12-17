import { termToId } from "../rdfjs/datasetCore.js";
import {
  OWL_VOCABULARY as owl,
  SWRL_VOCABULARY as swrl,
} from "../rdfjs/vocabulary.js";
import { isRestrictionOperand, isRestrictionSlot } from "./javaRdfPending.js";

// Keep only the authored choices distinct graph rows cannot recover:
// selected restriction operands, the first inverse resource, and XML sides
// admitted on the original named receiver. Pending claims never edit them.
export class JavaRdfAuthoredInputs {
  #operands = new Map();
  #sides = new Map();
  #payloadSubjects;
  #rules;

  constructor(rules) {
    this.#rules = rules;
  }

  observe(event, subject, beforeRedirect = false) {
    const predicate = event.predicate.term.value;
    if (
      beforeRedirect &&
      (predicate === swrl.body || predicate === swrl.head) &&
      this.#rules.has(subject.term.value)
    ) {
      let sides = this.#sides.get(subject);
      if (!sides) this.#sides.set(subject, (sides = new Map()));
      let values = sides.get(predicate);
      if (!values) sides.set(predicate, (values = new Map()));
      const key = termToId(event.quad.object);
      if (!values.has(key)) values.set(key, event);
      return;
    }

    const literal = event.object.term.termType === "Literal";
    const slot = isRestrictionSlot(predicate);
    if (
      (!isRestrictionOperand(predicate) && predicate !== owl.inverseOf) ||
      (literal && (slot || predicate === owl.inverseOf)) ||
      (!literal &&
        !slot &&
        predicate !== owl.inverseOf &&
        predicate !== owl.hasValue)
    )
      return;

    let fields = this.#operands.get(subject);
    if (!fields) this.#operands.set(subject, (fields = new Map()));
    let values = fields.get(predicate);
    if (!values) fields.set(predicate, (values = {}));
    const kind = literal ? "literal" : "resource";
    if (slot || !values[kind])
      values[kind] = event.subject === subject ? event : { ...event, subject };
  }

  operand(subject, predicate) {
    const values = this.#operands.get(subject)?.get(predicate);
    return values?.resource ?? values?.literal;
  }

  ruleSide(subject, predicate) {
    return this.#sides.get(subject)?.get(predicate);
  }

  hasRuleSides(subject) {
    return this.#sides.has(subject);
  }

  recordPayloadSubject(receiver, subject) {
    if (receiver !== subject)
      (this.#payloadSubjects ??= new Map()).set(receiver, subject);
  }

  payloadSubject(receiver) {
    return this.#payloadSubjects?.get(receiver) ?? receiver;
  }
}
