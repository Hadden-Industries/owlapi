import { OWLSyntaxError } from "../../io/errors.js";
import {
  BUILT_IN_ANNOTATION_PROPERTIES,
  BUILT_IN_DATA_PROPERTIES,
  BUILT_IN_OBJECT_PROPERTIES,
  OWL1_OBJECT_PROPERTY_TYPES,
  RDF_VOCABULARY as R,
  RDFS_VOCABULARY as S,
  OWL_VOCABULARY as O,
} from "../rdfjs/vocabulary.js";
import { javaDataRange } from "./javaRdfVocabulary.js";

// owl:inverseOf is also evidence about both endpoints.
export const OBJECT_ONLY_CHARACTERISTICS = new Set([
  O.AsymmetricProperty,
  O.InverseFunctionalProperty,
  O.IrreflexiveProperty,
  O.ReflexiveProperty,
  O.SymmetricProperty,
  O.TransitiveProperty,
]);

export class PropertyEvidence {
  NamedNode = new Map();
  BlankNode = new Map();

  entry({ termType, value }) {
    const entries = this[termType];
    let entry = entries.get(value);
    if (!entry) {
      entry = {
        blank: termType === "BlankNode",
        isClass: false,
        isDatatype: false,
        objectOnlyCharacteristic: false,
        ranges: [],
        related: [],
      };
      entries.set(value, entry);
    }
    return entry;
  }
  relate(subject, object) {
    const left = this.entry(subject);
    const right = this.entry(object);
    left.related.push(right);
    right.related.push(left);
  }
  inverse(subject, object) {
    if (subject.termType === "NamedNode")
      this.entry(subject).objectOnlyCharacteristic = true;
    if (object.termType === "NamedNode")
      this.entry(object).objectOnlyCharacteristic = true;
  }
  type(subject, object, isAssertionType) {
    if (object.termType !== "NamedNode") return;
    if (isAssertionType?.(object.value)) this.entry(object).isClass = true;
    if (subject.termType !== "NamedNode") {
      if (isAssertionType && object.value === O.Class)
        this.entry(subject).declaredClass = true;
      if (
        isAssertionType &&
        (object.value === S.Datatype || object.value === O.DataRange)
      )
        this.entry(subject).declaredDatatype = true;
      return;
    }
    if (OBJECT_ONLY_CHARACTERISTICS.has(object.value))
      this.entry(subject).objectOnlyCharacteristic = true;
    else if (object.value === O.Class || object.value === S.Class)
      this.entry(subject).isClass = true;
    else if (object.value === S.Datatype) this.entry(subject).isDatatype = true;
    else if (isAssertionType && object.value === O.DataRange)
      this.entry(subject).declaredDatatype = true;
  }
}

// Traverse subproperty and equivalence edges from all permitted singleton
// declarations. A path through an inverse can only lead to an object role.
// Keep the distance to that role separately: a closer annotation declaration
// on a named neighbor cannot mask an object declaration beyond it.
async function nearestDeclarations(
  index,
  declaredCategories,
  permitted,
  execution,
) {
  const nearest = new Map();
  const objects = new Map();
  const pending = [];
  const enqueue = (seen, entry, distance, category) => {
    if (seen.has(entry)) return;
    const state = { entry, distance, category, objectOnly: seen === objects };
    seen.set(entry, state);
    pending.push(state);
  };
  for (const [iri, roles] of declaredCategories) {
    const pause = execution.cooperate();
    if (pause) await pause;
    if (roles.length !== 1 || !permitted.has(roles[0])) continue;
    const entry = index.NamedNode.get(iri);
    if (!entry?.related.length) continue;
    enqueue(nearest, entry, 0, roles[0]);
    if (roles[0] === "object") enqueue(objects, entry, 0, "object");
  }
  for (let cursor = 0; cursor < pending.length; cursor++) {
    const pause = execution.cooperate();
    if (pause) await pause;
    const state = pending[cursor];
    const { entry, distance, objectOnly } = state;
    for (const neighbor of entry.related) {
      const turn = execution.cooperate();
      if (turn) await turn;
      if (objectOnly) {
        enqueue(objects, neighbor, distance + 1, "object");
        if (entry.blank && !neighbor.blank)
          enqueue(nearest, neighbor, distance + 1);
      } else {
        // The previous layer is complete. Resolve equal distances in the
        // original outgoing order, independent of declaration seed order.
        if (!state.category) {
          const previous = (neighbor.blank ? objects : nearest).get(neighbor);
          if (previous?.distance === distance - 1)
            state.category = previous.category;
        }
        if (!neighbor.blank) enqueue(nearest, neighbor, distance + 1);
      }
    }
  }
  return nearest;
}

// The original document declarations determine every decision. Only the
// graph interpreter applies it to dispatch. Java retains simultaneous roles.
export async function resolvePropertyCategories({
  categorySets,
  configuration,
  diagnostics,
  execution,
  preferAnnotation,
  getIndex,
  categoryFromRanges,
  apply,
}) {
  const declared = new Map();
  for (const [name, values] of categorySets) {
    for (const iri of values) {
      const pause = execution.cooperate();
      if (pause) await pause;
      const existing = declared.get(iri);
      if (existing) existing.push(name);
      else declared.set(iri, [name]);
    }
  }
  const inferred = new Map();
  for (const [iri, categories] of declared) {
    const pause = execution.cooperate();
    if (pause) await pause;
    if (categories.length < 2) continue;
    if (configuration.parsingMode !== "compatible") {
      throw new OWLSyntaxError(
        "An IRI cannot identify conflicting OWL property categories",
        { iri, propertyCategories: categories },
      );
    }
    const permitted = new Set(categories);
    let evidence = "precedence";
    let resolvedCategory;
    if (
      preferAnnotation &&
      categories.length === 2 &&
      permitted.has("annotation") &&
      permitted.has("data")
    ) {
      resolvedCategory = "annotation";
    } else {
      const index = getIndex();
      const entry = index.NamedNode.get(iri);
      resolvedCategory = categoryFromRanges(iri, index, permitted);
      if (resolvedCategory) evidence = "range";
      else if (entry?.objectOnlyCharacteristic && permitted.has("object")) {
        resolvedCategory = "object";
        evidence = "characteristic";
      } else if (entry?.related.length) {
        // Cache both hits and misses per permitted role set (at most four).
        const key = categories.join("|");
        if (!inferred.has(key))
          inferred.set(
            key,
            await nearestDeclarations(index, declared, permitted, execution),
          );
        resolvedCategory = inferred.get(key).get(entry)?.category;
        if (resolvedCategory) evidence = "inferred";
      }
      resolvedCategory ??= permitted.has("data") ? "data" : "object";
    }
    apply?.(iri, categories, resolvedCategory);
    if (configuration.collectWarnings) {
      // Announce the first unevidenced object/annotation pair distinctly.
      diagnostics.push({
        code:
          evidence === "precedence" && !permitted.has("data")
            ? "RDF_PROPERTY_CATEGORY_PUNNING_UNEVIDENCED"
            : "RDF_PROPERTY_CATEGORY_PUNNING",
        declaredCategories: [...categories].sort(),
        evidence,
        iri,
        message: "An IRI was declared in more than one OWL property category",
        resolvedCategory,
        severity: "warning",
      });
    }
  }
}

export function warnRecoveredClass(diagnostics, iri) {
  diagnostics.push({
    code: "RDF_RDFS_CLASS",
    iri,
    severity: "warning",
    message:
      "A class was declared with rdfs:Class and was recovered as an OWL class",
  });
}

export function warnRecoveredProperty(
  diagnostics,
  iri,
  category,
  malformed = false,
) {
  diagnostics.push({
    code: "RDF_UNTYPED_PROPERTY",
    iri,
    severity: "warning",
    message: malformed
      ? "A malformed rdfs:Property type was recovered from the property's range"
      : "A property was declared only as rdf:Property and its category was recovered from its range",
    resolvedCategory: category,
  });
}

export function warnUndeclaredAnnotation(diagnostics, iri) {
  diagnostics.push({
    code: "RDF_UNDECLARED_ANNOTATION_PROPERTY",
    iri,
    severity: "warning",
    message:
      "A property used in an assertion was undeclared and was taken as an annotation property",
  });
}

export function recoverableAnnotation(
  subject,
  object,
  vocabularySubject,
  carrier,
) {
  return (
    carrier ||
    (subject.termType === "NamedNode" &&
      (object.termType === "Literal" ||
        (object.termType === "NamedNode" && vocabularySubject)))
  );
}

function rangeCategory(iri, index, execution, permitted) {
  let role;
  for (const range of index.NamedNode.get(iri)?.ranges ?? []) {
    execution.checkEach();
    const entry = index[range.termType].get(range.value);
    const cls = entry?.isClass || entry?.declaredClass;
    const data =
      entry?.isDatatype ||
      entry?.declaredDatatype ||
      (range.termType === "NamedNode" && javaDataRange(range.value));
    if (range.termType === "BlankNode" && !!data === !!cls) continue;
    if (data && !cls) {
      if (!permitted || permitted.has("data")) return "data";
    } else if (!permitted || permitted.has("object")) role = "object";
  }
  return role;
}

// Record only authored category evidence and the built-ins. In particular,
// a role inferred while streaming a restriction is not a declaration.
export class JavaRdfPunning {
  #input;
  #sets = new Map([
    ["annotation", new Set(BUILT_IN_ANNOTATION_PROPERTIES)],
    ["data", new Set(BUILT_IN_DATA_PROPERTIES)],
    ["object", new Set(BUILT_IN_OBJECT_PROPERTIES)],
  ]);
  #conflict = false;
  #resolved = new Map();
  #classes = new Set();
  #datatypes = new Set();
  #legacyClasses = new Set();
  #legacyProperties = new Set();
  #legacyAnnotations = new Set();
  #ranged = new WeakSet();
  #carriers = new Set();
  #recovered = new Set();

  constructor(input) {
    this.#input = input;
  }
  observe({ subject, predicate, object }) {
    if (
      predicate.term.value === S.range &&
      this.#input.configuration.collectWarnings &&
      (object.term.termType === "NamedNode" ||
        object.term.termType === "BlankNode")
    )
      this.#ranged.add(subject);
    if (predicate.term.value !== R.type || object.term.termType !== "NamedNode")
      return;
    const type = object.term.value;
    const named = subject.term.termType === "NamedNode";
    if (
      type === O.Ontology ||
      (!named && (type === O.Axiom || type === O.Annotation))
    )
      this.#carriers.add(subject);
    if (!named) return;
    const iri = subject.term.value;
    if (type === S.Class) this.#legacyClasses.add(iri);
    else if (type === O.Class) this.#classes.add(iri);
    else if (type === S.Datatype || type === O.DataRange)
      this.#datatypes.add(iri);
    else if (type === R.Property) this.#legacyProperties.add(iri);
    let role;
    if (type === O.ObjectProperty || OWL1_OBJECT_PROPERTY_TYPES.has(type))
      role = "object";
    else if (type === O.DatatypeProperty) role = "data";
    else if (type === O.AnnotationProperty || type === O.OntologyProperty)
      role = "annotation";
    else return;
    if (!this.#conflict) {
      for (const [name, set] of this.#sets)
        if (name !== role && set.has(iri)) this.#conflict = true;
    }
    this.#sets.get(role).add(iri);
  }

  #declared(iri) {
    return (
      this.#sets.get("annotation").has(iri) ||
      this.#sets.get("object").has(iri) ||
      this.#sets.get("data").has(iri)
    );
  }

  /** Only a rule's annotation reader needs one category for a punned IRI. */
  ruleCategory(iri) {
    return this.#resolved.get(iri);
  }

  annotationWarning({ subject, predicate, object, quad }) {
    const { configuration, diagnostics } = this.#input;
    const iri = predicate.term.value;
    if (
      !configuration.collectWarnings ||
      this.#declared(iri) ||
      this.#legacyAnnotations.has(iri) ||
      this.#ranged.has(predicate) ||
      this.#recovered.has(iri)
    )
      return;
    const name = subject.term.value;
    const vocabularySubject =
      this.#declared(name) ||
      this.#classes.has(name) ||
      (this.#legacyClasses.has(name) && !this.#datatypes.has(name)) ||
      this.#legacyAnnotations.has(name);
    if (
      !recoverableAnnotation(
        subject.term,
        object.term,
        vocabularySubject,
        this.#carriers.has(subject),
      )
    )
      return;
    this.#recovered.add(iri);
    warnUndeclaredAnnotation(diagnostics, quad.predicate.value);
  }
  async report() {
    const { execution, configuration, diagnostics } = this.#input;
    if (configuration.collectWarnings) {
      for (const iri of this.#legacyClasses) {
        const pause = execution.cooperate();
        if (pause) await pause;
        if (!this.#classes.has(iri) && !this.#datatypes.has(iri))
          warnRecoveredClass(diagnostics, iri);
      }
    }
    if (
      !this.#conflict &&
      !(configuration.collectWarnings && this.#legacyProperties.size)
    )
      return;
    const index = await this.#input.readPropertyEvidence();
    if (configuration.collectWarnings) {
      for (const iri of this.#legacyProperties) {
        const pause = execution.cooperate();
        if (pause) await pause;
        if (this.#declared(iri)) continue;
        const role = rangeCategory(iri, index, execution);
        if (role) warnRecoveredProperty(diagnostics, iri, role);
        else {
          // A bare rdf:Property can itself carry annotations, but does not
          // justify warning about its own use as an undeclared predicate.
          const entry = index.NamedNode.get(iri);
          if (
            !entry?.objectOnlyCharacteristic &&
            !entry?.usedAsRestrictionProperty
          )
            this.#legacyAnnotations.add(iri);
        }
      }
    }
    if (!this.#conflict) return;
    await resolvePropertyCategories({
      categorySets: this.#sets,
      configuration,
      diagnostics,
      execution,
      preferAnnotation: true,
      getIndex: () => index,
      apply: (iri, _, category) => this.#resolved.set(iri, category),
      categoryFromRanges(iri, index, permitted) {
        return rangeCategory(iri, index, execution, permitted);
      },
    });
  }
}
