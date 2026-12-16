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

  constructor(input) {
    this.#input = input;
  }
  declare(iri, type) {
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
  // A direct translation has no prepared manager index. Only read the
  // authored rows needed for a decision, once for all conflicting IRIs.
  async #directEvidence() {
    const { read, execution, isAssertionType } = this.#input;
    const index = new PropertyEvidence();
    for (const quad of read.indexedQuads({
      predicates: [
        R.type,
        S.range,
        S.subPropertyOf,
        O.equivalentProperty,
        O.inverseOf,
      ],
      replay: true,
      interval: 512,
    })) {
      if (!quad) {
        const pause = execution.cooperateBatch();
        if (pause) await pause;
        continue;
      }
      const { subject, object, predicate } = quad;
      if (object.termType === "Literal") continue;
      switch (predicate.value) {
        case S.range:
          if (subject.termType === "NamedNode")
            index.entry(subject).ranges.push(object);
          break;
        case R.type:
          index.type(subject, object, isAssertionType);
          break;
        case O.inverseOf:
          index.inverse(subject, object);
          break;
        default:
          index.relate(subject, object);
      }
    }
    return index;
  }
  async report() {
    if (!this.#conflict) return;
    const { execution, configuration, diagnostics, propertyEvidence } =
      this.#input;
    const index = propertyEvidence.index ?? (await this.#directEvidence());
    await resolvePropertyCategories({
      categorySets: this.#sets,
      configuration,
      diagnostics,
      execution,
      preferAnnotation: true,
      getIndex: () => index,
      categoryFromRanges(iri, index, permitted) {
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
            if (permitted.has("data")) return "data";
          } else if (permitted.has("object")) role = "object";
        }
        return role;
      },
    });
  }
}
