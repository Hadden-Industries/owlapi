import { ResourceLimitError } from "../../io/errors.js";
import { StructuralSet } from "../../model/structural.js";

/** One attempt's settled output and the additions of at most one redispatch. */
export class JavaRdfAxiomAdmission {
  #sink;
  #limit;
  #removed = new StructuralSet();
  #pending;
  #last;
  #additions = 0;

  constructor(sink, limit) {
    this.#sink = sink;
    this.#limit = limit;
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

  add(axiom) {
    this.#last = axiom;
    if (!this.#sink.has(axiom) && !this.#removed.has(axiom)) {
      if (this.#pending) this.#pending.add(axiom);
      else {
        this.#check(this.#sink.size + 1);
        this.#sink.add(axiom);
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
    const base = this.#last?.annotations.length
      ? this.#last.getAxiomWithoutAnnotations()
      : undefined;
    let count = this.#sink.size + this.#pending.size;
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
    }
    for (const axiom of this.#pending)
      if (!this.#removed.has(axiom)) this.#sink.add(axiom);
    this.#pending = undefined;
  }
}
