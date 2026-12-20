import { OWLSyntaxError } from "../../io/errors.js";
import {
  BUILT_IN_ANNOTATION_PROPERTIES,
  BUILT_IN_DATA_PROPERTIES,
  BUILT_IN_OBJECT_PROPERTIES,
  OWL1_OBJECT_PROPERTY_TYPES,
  OWL_NAMESPACE,
  RDF_NAMESPACE,
  RDFS_NAMESPACE,
  RDF_VOCABULARY as R,
  RDFS_VOCABULARY as S,
  OWL_VOCABULARY as O,
} from "../rdfjs/vocabulary.js";
import { javaDataRange } from "./javaRdfVocabulary.js";

export const LEGACY_RDFS_PROPERTY = RDFS_NAMESPACE + "Property";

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

export function warnAnnotationFallback(diagnostics, iri, subject) {
  diagnostics.push({
    code: "RDF_UNDECLARED_ANNOTATION_PROPERTY",
    iri,
    subject,
    severity: "warning",
    message:
      "An assertion used an undeclared property and was kept as an annotation",
  });
}

export function warnClassRange(diagnostics, details) {
  diagnostics.push({
    code: "RDF_OWL_FULL_DATA_PROPERTY_RANGE_AS_CLASS",
    message:
      "An OWL Full data-property range encoded as a class expression was reconstructed as an object-property range",
    severity: "warning",
    ...details,
  });
}

export function warnCategoryReuse(
  diagnostics,
  iri,
  existingCategories,
  requestedCategory,
) {
  diagnostics.push({
    code: "RDF_PROPERTY_CATEGORY_REUSE",
    existingCategories,
    iri,
    message:
      "A property was reused in another OWL property category for this axiom",
    requestedCategory,
    severity: "warning",
  });
}

// Residual severity depends on the predicate and its endpoints. A namespace
// reserved for dispatch does not by itself make every RDF term significant.
export function owlSignificant(
  subject,
  predicate,
  object,
  knownPredicate,
  knownSubject,
) {
  if (
    predicate.startsWith(OWL_NAMESPACE) ||
    predicate.startsWith(RDFS_NAMESPACE) ||
    predicate === R.type ||
    predicate === R.first ||
    predicate === R.rest ||
    knownPredicate
  )
    return true;
  if (subject.termType === "NamedNode") return knownSubject;
  return (
    object.termType === "NamedNode" &&
    (object.value.startsWith(OWL_NAMESPACE) ||
      object.value.startsWith(RDFS_NAMESPACE) ||
      object.value.startsWith(RDF_NAMESPACE))
  );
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

// The graph reader can also use its imported declarations and replay.
// The diagnostic reader supplies only authored facts. Never use a shared
// target as a fresh seed for a second property.
export function* collectRangeSiblings(index, execution, evidence, policy) {
  const { definitions, properties, objects, shared } = evidence;
  let visits = 0;
  for (const [value, entry] of index.NamedNode) {
    if (++visits % 512 === 0) yield;
    execution.checkEach();
    if (entry.equivalent && policy.data({ termType: "NamedNode", value }))
      definitions.add(value);
  }
  for (const iri of definitions) {
    for (const value of index.NamedNode.get(iri).equivalent) {
      if (++visits % 512 === 0) yield;
      execution.checkEach();
      if (!policy.classOnly({ termType: "NamedNode", value }))
        definitions.add(value);
    }
  }
  for (const [iri, { ranges }] of index.NamedNode) {
    if (++visits % 512 === 0) yield;
    execution.checkEach();
    if (iri === R.type) continue;
    for (const range of ranges) {
      if (++visits % 512 === 0) yield;
      execution.checkEach();
      if (!objects.has(iri) && policy.cls(range)) objects.add(iri);
      if (!properties.has(iri) && policy.data(range)) properties.add(iri);
      if (objects.has(iri) && properties.has(iri)) break;
    }
  }
  if (properties.size) policy.replay?.();
  for (const iri of properties) {
    if (++visits % 512 === 0) yield;
    execution.checkEach();
    if (objects.has(iri)) continue;
    for (const range of index.NamedNode.get(iri).ranges) {
      if (++visits % 512 === 0) yield;
      execution.checkEach();
      if (range.termType === "NamedNode") shared.add(range.value);
    }
  }
}

export function rangeEvidence() {
  return {
    definitions: new Set(),
    properties: new Set(),
    objects: new Set(),
    shared: new Set(),
  };
}

async function diagnosticRanges(
  index,
  execution,
  declaredClass,
  declaredDatatype,
) {
  const evidence = rangeEvidence();
  const entry = (term) => index[term.termType].get(term.value);
  const data = (term) =>
    entry(term)?.isDatatype ||
    entry(term)?.declaredDatatype ||
    declaredDatatype(term) ||
    (term.termType === "NamedNode" &&
      (javaDataRange(term.value) || evidence.definitions.has(term.value)));
  const cls = (term) =>
    entry(term)?.isClass ||
    entry(term)?.declaredClass ||
    entry(term)?.restriction ||
    declaredClass(term) ||
    (term.termType === "NamedNode" &&
      (term.value === O.Thing ||
        term.value === O.Nothing ||
        (term.value === RDFS_NAMESPACE + "Resource" && !data(term))));
  const steps = collectRangeSiblings(index, execution, evidence, {
    data,
    cls,
    classOnly: (term) => cls(term) && !data(term),
  });
  while (!steps.next().done) {
    const turn = execution.cooperateBatch();
    if (turn) await turn;
  }
  return {
    data,
    cls,
    shared: evidence.shared,
    contributors: evidence.properties,
  };
}

function rangeCategory(iri, index, ranges, execution, permitted) {
  // An object/annotation pair needs its own datatype witness before it
  // inherits a shared range. Direct datatype targets always stand alone.
  const inherit =
    iri === R.type ||
    !permitted?.has("object") ||
    permitted.has("data") ||
    ranges.contributors.has(iri);
  let role;
  for (const range of index.NamedNode.get(iri)?.ranges ?? []) {
    execution.checkEach();
    const cls = ranges.cls(range);
    const data =
      ranges.data(range) ||
      (inherit &&
        range.termType === "NamedNode" &&
        ranges.shared.has(range.value));
    if (range.termType === "BlankNode" && !!data === !!cls) continue;
    if (data && !cls) {
      if (!permitted || permitted.has("data")) return "data";
    } else if (!permitted || permitted.has("object")) role = "object";
  }
  return role;
}

const MIXED_SUBPROPERTY_SUPPORT = Symbol("Mixed subproperty categories");

// Keep declared and admitted diagnostic evidence separate from the roles
// inferred while streaming. Neither diagnostic source may change dispatch.
export class JavaRdfPunning {
  #input;
  #sets = new Map([
    ["annotation", new Set(BUILT_IN_ANNOTATION_PROPERTIES)],
    ["data", new Set(BUILT_IN_DATA_PROPERTIES)],
    ["object", new Set(BUILT_IN_OBJECT_PROPERTIES)],
  ]);
  #conflict = false;
  #resolved = new Map();
  #classes = new Set([O.Thing, O.Nothing]);
  // The graph reader seeds only these diagnostic datatypes. Java's wider
  // datatype vocabulary is reserved for dispatch and range evidence.
  #datatypes = new Set([R.langString, R.xmlLiteral, S.Literal]);
  #blankClasses = new Set();
  #blankDatatypes = new Set();
  #legacyClasses = new Set();
  #legacyProperties = new Map();
  #implicit = new WeakSet();
  #subproperties;
  #warningCandidates = [];
  #characteristics = new Map();
  #earlyCharacteristics;
  #declarationsReported = false;
  #typed = new WeakSet();
  #ruleClasses = new WeakSet();
  #ruleObjects = new WeakSet();
  #ruleData = new WeakSet();
  #independentData = new WeakSet();
  #acceptedObjectRanges;
  #acceptedDataPredicates;
  #acceptedDisjointObjects;
  #inverses = new Map();
  #canonical;
  #aliases;
  #legacyAnnotations = new Set();
  #ranged = new WeakSet();
  #carriers = new Set();
  #recovered = new Map();

  constructor(input, canonical) {
    this.#input = input;
    this.#canonical = canonical;
  }
  observe({ subject, predicate, object, quad }) {
    // Keep only vocabulary spellings that affect a diagnostic lookup.
    // The original row remains the source of warning coordinates.
    if (predicate.term.value !== quad.predicate.value) {
      this.#aliases ??= new Map();
      let names = this.#aliases.get(predicate.term.value);
      if (!names) this.#aliases.set(predicate.term.value, (names = new Set()));
      names.add(quad.predicate.value);
    } else if (
      object.term.termType === "NamedNode" &&
      object.term.value !== quad.object.value
    ) {
      this.#aliases ??= new Map();
    }
    if (
      predicate.term.value === O.inverseOf &&
      object.term.termType !== "Literal"
    ) {
      this.#implicit.add(subject);
      this.#implicit.add(object);
    }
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
    if (named) this.declareEffective(subject, type);
  }

  declareEffective(subject, type) {
    if (subject.term.termType === "BlankNode") {
      if (type === O.Class || type === S.Class)
        this.#blankClasses.add(subject.term.value);
      else if (type === S.Datatype)
        this.#blankDatatypes.add(subject.term.value);
      return;
    }
    // Other type markers may still be claimed by a rule. The assertion
    // constructor records the endpoints only if it actually runs.
    if (type === O.NamedIndividual) this.structuralUse(subject);
    const iri = subject.term.value;
    if (type === S.Class) this.#legacyClasses.add(iri);
    else if (type === O.Class) this.#classes.add(iri);
    else if (type === S.Datatype || type === O.DataRange)
      this.#datatypes.add(iri);
    else if (type === R.Property || type === LEGACY_RDFS_PROPERTY) {
      // The first marker explains range recovery. Any valid marker can
      // independently qualify a bare property for annotation recovery.
      const marker = this.#legacyProperties.get(iri);
      if (!marker)
        this.#legacyProperties.set(iri, {
          firstMalformed: type !== R.Property,
          hasValid: type === R.Property,
        });
      else if (type === R.Property) marker.hasValid = true;
    }
    if (OBJECT_ONLY_CHARACTERISTICS.has(type)) this.#implicit.add(subject);
    let role;
    if (type === O.ObjectProperty || OWL1_OBJECT_PROPERTY_TYPES.has(type))
      role = "object";
    else if (type === O.DatatypeProperty) role = "data";
    else if (type === O.AnnotationProperty || type === O.OntologyProperty)
      role = "annotation";
    else return;
    const category = this.#sets.get(role);
    if (!category || category.has(iri)) return;
    if (!this.#conflict) {
      for (const [name, set] of this.#sets)
        if (name !== role && set.has(iri)) this.#conflict = true;
    }
    category.add(iri);
  }

  #declared(iri) {
    return (
      this.#sets.get("annotation").has(iri) ||
      this.#sets.get("object").has(iri) ||
      this.#sets.get("data").has(iri)
    );
  }

  /** Resolve declarations before consulting any inferred rule-local role. */
  ruleCategory(iri) {
    const category = this.#resolved.get(iri);
    if (category) return category;
    for (const [role, iris] of this.#sets) if (iris.has(iri)) return role;
    return undefined;
  }

  equivalenceUse(key, requestedCategory) {
    if (
      !this.#input.configuration.collectWarnings ||
      key.term.termType !== "NamedNode"
    )
      return;
    this.#recordWarning({ kind: "equivalence", key, requestedCategory });
  }

  /** Accepted disjointness can diagnose a local reuse without adding a role. */
  disjointPropertyUse(key, requestedCategory, listed = false, report) {
    if (
      !this.#input.configuration.collectWarnings ||
      key.term.termType !== "NamedNode"
    )
      return;
    this.structuralUse(key);
    if (listed && requestedCategory === "object")
      (this.#acceptedDisjointObjects ??= new WeakSet()).add(key);
    if (report) {
      report.keys.push(key);
      return;
    }
    this.#recordWarning({
      kind: "disjoint-property",
      key,
      requestedCategory,
      listed,
    });
  }

  disjointListUse(report) {
    this.#recordWarning({ kind: "disjoint-list", report });
  }

  #disjointCategory(key, listed) {
    return (
      this.ruleCategory(key.term.value) ??
      (listed && this.#acceptedDisjointObjects?.has(key) ? "object" : undefined)
    );
  }

  #subpropertyEndpoint(key, category) {
    if (key.term.termType !== "NamedNode") return undefined;
    this.#subproperties ??= new Map();
    let node = this.#subproperties.get(key);
    if (!node) {
      node = { iri: key.term.value };
      this.#subproperties.set(key, node);
    }
    if (category !== "annotation") (node.logical ??= new Set()).add(category);
    return node;
  }

  /** Record an admitted logical link or a handled annotation link. */
  subpropertyUse(subject, object, category) {
    if (!this.#input.configuration.collectWarnings) return;
    if (
      category === "annotation" &&
      (subject.term.termType !== "NamedNode" ||
        object.term.termType !== "NamedNode")
    )
      return;
    const from = this.#subpropertyEndpoint(subject, category);
    const to = this.#subpropertyEndpoint(object, category);
    if (category === "annotation" && from !== to) {
      (from.adjacent ??= new Set()).add(to);
      (to.adjacent ??= new Set()).add(from);
    }
  }

  async #projectSubproperties() {
    if (!this.#subproperties) return;
    const { execution } = this.#input;
    for (const root of this.#subproperties.values()) {
      const pause = execution.cooperate();
      if (pause) await pause;
      if (!root.adjacent) continue;
      const component = [root];
      const annotation = { grounded: false };
      // Only a handled annotation link can carry annotation grounding.
      // Accepted logical categories stay on the endpoints of their axiom.
      root.annotation = annotation;
      for (let cursor = 0; cursor < component.length; cursor++) {
        const node = component[cursor];
        const turn = execution.cooperate();
        if (turn) await turn;
        const declared = this.ruleCategory(node.iri);
        if (declared === "annotation") annotation.grounded = true;
        for (const neighbor of node.adjacent) {
          const pause = execution.cooperate();
          if (pause) await pause;
          if (neighbor.annotation) continue;
          neighbor.annotation = annotation;
          component.push(neighbor);
        }
        node.adjacent = undefined;
      }
    }
  }

  #subpropertyCategory(key) {
    const node = this.#subproperties?.get(key);
    const logical = node?.logical;
    if (node?.annotation?.grounded)
      return logical?.size ? MIXED_SUBPROPERTY_SUPPORT : "annotation";
    if (logical?.size === 1) return logical.values().next().value;
    return logical?.size ? MIXED_SUBPROPERTY_SUPPORT : undefined;
  }

  #groundedAnnotation(key) {
    return this.#subproperties?.get(key)?.annotation?.grounded;
  }

  #settledCategory(key) {
    return this.ruleCategory(key.term.value) ?? this.#subpropertyCategory(key);
  }

  #acceptedCategory(key, requested) {
    const logical = this.#subproperties?.get(key)?.logical;
    if (logical?.has(requested)) return requested;
    const opposite = requested === "data" ? "object" : "data";
    if (logical?.has(opposite)) return opposite;
    if (this.#groundedAnnotation(key)) return "annotation";
    return this.#implicit.has(key) ? "object" : undefined;
  }

  // Only accepted structural reads contribute, never provisional roles
  // observed by a range probe. Keep the document's interned term identity.
  structuralUse(key) {
    if (
      !this.#input.configuration.collectWarnings ||
      key.term.termType !== "NamedNode"
    )
      return;
    this.#typed.add(key);
  }

  ruleOperandUse(key, role) {
    if (key.term.termType !== "NamedNode") return;
    // Scoped expression constructors precede assertion recovery. Their
    // roles qualify warnings without becoming dispatch declarations.
    if (role === "class") this.#ruleClasses.add(key);
    if (role === "object") this.#ruleObjects.add(key);
    if (role === "independent-data") this.#ruleData.add(key);
  }

  objectUse(key) {
    return this.#ruleObjects.has(key);
  }

  #diagnosticProperty(key) {
    return (
      key.term.termType === "NamedNode" &&
      (this.#declared(key.term.value) ||
        this.objectUse(key) ||
        this.#ruleData.has(key))
    );
  }

  significant({ subject, predicate, object }) {
    // A failed range probe can transfer a role to another subject. Only
    // authored evidence and accepted property recoveries count here.
    const name = subject.term.value;
    const property = (key) =>
      key.term.termType === "NamedNode" &&
      (this.#diagnosticProperty(key) ||
        this.#independentData.has(key) ||
        this.#subproperties?.get(key)?.logical?.size ||
        this.#groundedAnnotation(key) ||
        this.#implicit.has(key) ||
        this.#legacyAnnotations.has(key.term.value) ||
        this.#recovered.has(key.term.value));
    return owlSignificant(
      subject.term,
      predicate.term.value,
      object.term,
      property(predicate),
      subject.term.termType === "NamedNode" &&
        (property(subject) ||
          this.#typed.has(subject) ||
          this.#classes.has(name) ||
          this.#legacyClasses.has(name) ||
          this.#datatypes.has(name)),
    );
  }

  rangeWarning(event, role) {
    if (
      role !== "object" ||
      !this.#input.configuration.collectWarnings ||
      event.subject.term.termType !== "NamedNode"
    )
      return;
    // This callback follows object range admission. Merely observing a
    // range can inform recovery, but cannot establish an independent use.
    (this.#acceptedObjectRanges ??= new WeakSet()).add(event.subject);
    this.#recordWarning({ kind: "range", event });
  }

  // Characteristics can be emitted before later evidence settles the
  // diagnostic category. Retain each actual use once, without re-dispatch.
  characteristicUse({ subject, object }) {
    if (
      !this.#input.configuration.collectWarnings ||
      subject.term.termType !== "NamedNode"
    )
      return;
    let types = this.#characteristics.get(subject);
    if (!types) this.#characteristics.set(subject, (types = new Set()));
    const type = object.term.value;
    if (types.has(type)) return;
    types.add(type);
    const candidate = { kind: "characteristic", key: subject };
    if (this.#declarationsReported) this.#recordWarning(candidate);
    else (this.#earlyCharacteristics ??= []).push(candidate);
  }

  /** Record an accepted self restriction or sole functional object use. */
  acceptedObjectUse(key, operation) {
    if (
      this.#input.configuration.collectWarnings &&
      key.term.termType === "NamedNode"
    )
      this.#recordWarning({ kind: "accepted-object-use", key, operation });
  }

  #warnObjectUse(output, iri, category) {
    if (category === "data" || category === "annotation")
      warnCategoryReuse(output, iri, [category], "object");
  }

  // Keep the consuming reader's diagnostic evidence through the inverse
  // pass without publishing it as a visit-time role or rule declaration.
  independentDataUse(key) {
    if (
      !this.#input.configuration.collectWarnings ||
      key.term.termType !== "NamedNode"
    )
      return;
    this.#independentData.add(key);
  }

  /** A consuming operand can establish the predicate without opposing another use. */
  dataPredicateUse(key) {
    if (
      this.#input.configuration.collectWarnings &&
      key.term.termType === "NamedNode"
    )
      (this.#acceptedDataPredicates ??= new WeakSet()).add(key);
  }

  #objectReuseAuthority(key) {
    return (
      this.ruleCategory(key.term.value) ??
      (this.#acceptedObjectRanges?.has(key) ? "object" : undefined)
    );
  }

  #requestedObjectCategory(key) {
    const established = this.#objectReuseAuthority(key);
    if (established) return established;
    const category = this.#subpropertyCategory(key);
    if (category === MIXED_SUBPROPERTY_SUPPORT || category === "object")
      return undefined;
    return this.#independentData.has(key) ? "data" : category;
  }

  // Admission keeps one reference per distinct link in authored order.
  // Only an axiom constructor can confirm a use, in Java visit order.
  inverseCandidate(event) {
    if (
      this.#input.configuration.collectWarnings &&
      event.object.term.termType !== "Literal"
    )
      this.#inverses.set(event, false);
  }

  inverseUse(event) {
    if (this.#inverses.has(event)) this.#inverses.set(event, true);
  }

  #canRecoverAnnotation(predicate) {
    const iri = predicate.term.value;
    return (
      !this.#diagnosticProperty(predicate) &&
      !this.#legacyAnnotations.has(iri) &&
      !this.#ranged.has(predicate) &&
      !this.#recovered.has(iri)
    );
  }

  #recordWarning(candidate) {
    candidate.position = this.#input.diagnostics.length;
    candidate.index = this.#warningCandidates.length;
    this.#warningCandidates.push(candidate);
  }

  annotationWarning(event, objectLiteral, suppressed, reservedPredicate) {
    const { subject, object } = event;
    const name = subject.term.value;
    const carrier = this.#carriers.has(subject);
    const fallback =
      subject.term.termType === "BlankNode" &&
      object.term.termType === "Literal" &&
      !carrier &&
      this.#input.configuration.loadAnnotationAxioms;
    const vocabularySubject =
      subject.term.termType === "NamedNode" &&
      (this.#implicit.has(subject) ||
        this.#diagnosticProperty(subject) ||
        this.#ruleClasses.has(subject) ||
        this.#classes.has(name) ||
        (this.#legacyClasses.has(name) && !this.#datatypes.has(name)) ||
        this.#legacyAnnotations.has(name));
    this.#recordWarning({
      kind: "annotation",
      event,
      objectLiteral,
      suppressed,
      reservedPredicate,
      fallback,
      recoverable: recoverableAnnotation(
        subject.term,
        object.term,
        vocabularySubject,
        carrier,
      ),
    });
  }

  #resolveWarning(candidate, output) {
    if (candidate.kind === "characteristic") {
      const { key } = candidate;
      this.#warnObjectUse(
        output,
        key.term.value,
        this.#requestedObjectCategory(key),
      );
      return;
    }
    if (candidate.kind === "accepted-object-use") {
      const { key } = candidate;
      const iri = key.term.value;
      const self = candidate.operation === "self";
      let category = self
        ? (this.#objectReuseAuthority(key) ?? this.#subpropertyCategory(key))
        : this.#settledCategory(key);
      if (category === undefined && self) {
        if (this.#independentData.has(key)) category = "data";
        else {
          const recoveryIndex = this.#recovered.get(iri);
          if (recoveryIndex !== undefined) {
            category = "annotation";
            // A self use may precede the assertion that explains its reuse.
            // Publish the recovery first without moving unrelated candidates.
            if (recoveryIndex > candidate.index)
              output.useCandidate(this.#warningCandidates[recoveryIndex]);
          }
        }
      }
      this.#warnObjectUse(output, iri, category);
      return;
    }
    if (candidate.kind === "equivalence") {
      const { key, requestedCategory } = candidate;
      const iri = key.term.value;
      const category =
        this.ruleCategory(iri) ??
        this.#acceptedCategory(key, requestedCategory);
      if (category && category !== requestedCategory)
        warnCategoryReuse(output, iri, [category], requestedCategory);
      return;
    }
    if (candidate.kind === "disjoint-property") {
      const { key, requestedCategory, listed } = candidate;
      const iri = key.term.value;
      const category = this.#disjointCategory(key, listed);
      if (category && category !== requestedCategory)
        warnCategoryReuse(output, iri, [category], requestedCategory);
      return;
    }
    const { subject, quad } = candidate.event;
    if (candidate.kind === "range") {
      if (this.#settledCategory(subject) === "data")
        warnClassRange(output, {
          property: quad.subject.value,
          range: quad.object.value,
        });
    }
  }

  #resolveAnnotationWarning(candidate, output) {
    const { subject, predicate, object, quad } = candidate.event;
    const iri = predicate.term.value;
    const declared = this.ruleCategory(iri);
    if (declared === "object" && this.#sets.get("annotation").has(iri)) return;
    const literal = object.term.termType === "Literal";
    const support = this.#subpropertyCategory(predicate);
    const scopedData = this.#ruleData.has(predicate);
    // An admitted object range can qualify this literal without adding a
    // category to resource assertions or replacing competing link evidence.
    const objectRangeLiteral =
      literal &&
      scopedData &&
      (support === undefined || support === "object") &&
      this.#acceptedObjectRanges?.has(predicate);
    const localCategory =
      declared ??
      (this.objectUse(predicate) || objectRangeLiteral
        ? "object"
        : scopedData
          ? "data"
          : undefined);
    const category = localCategory ?? support;
    // Local object evidence comes from declarations or consuming rules.
    if (
      candidate.suppressed &&
      localCategory !== "object" &&
      (localCategory || !support)
    )
      return;
    if (category === "data" || category === "annotation") return;
    if (
      literal &&
      (category === "object" || (!support && candidate.objectLiteral))
    ) {
      output.push({
        code: "RDF_OWL_FULL_OBJECT_PROPERTY_LITERAL",
        message:
          "An object property was asserted with a literal object and was recovered as an annotation",
        object: quad.object.value,
        predicate: quad.predicate.value,
        severity: "warning",
        subject: quad.subject.value,
      });
      return;
    }
    const knownDataPredicate =
      category === undefined &&
      (this.#independentData.has(predicate) ||
        this.#acceptedDataPredicates?.has(predicate));
    if (
      knownDataPredicate ||
      candidate.reservedPredicate ||
      !this.#canRecoverAnnotation(predicate)
    )
      return;
    if (
      candidate.recoverable ||
      (subject.term.termType === "NamedNode" &&
        object.term.termType === "NamedNode" &&
        (this.#subproperties?.get(subject)?.logical ||
          this.#groundedAnnotation(subject)))
    ) {
      this.#recovered.set(iri, candidate.index);
      warnUndeclaredAnnotation(output, quad.predicate.value);
    } else if (candidate.fallback) {
      candidate.pendingFallback = true;
    }
  }

  async #publishWarnings() {
    const { diagnostics, execution } = this.#input;
    let count = 0;
    let current;
    const output = {
      useCandidate: (candidate) => {
        current = candidate;
      },
      push: (warning) => {
        count++;
        if (current.warning) (current.followupWarnings ??= []).push(warning);
        else current.warning = warning;
      },
    };
    // Choose property-wide recoveries from the handled assertions before
    // resolving uses that depend on the recovered category.
    for (const candidate of this.#warningCandidates) {
      const pause = execution.cooperate();
      if (pause) await pause;
      if (candidate.kind !== "annotation") continue;
      current = candidate;
      this.#resolveAnnotationWarning(candidate, output);
    }
    for (const candidate of this.#warningCandidates) {
      const pause = execution.cooperate();
      if (pause) await pause;
      if (candidate.kind === "annotation") continue;
      current = candidate;
      if (candidate.kind === "disjoint-list") {
        // The entire ordered member sequence has one settled interpretation.
        // Each owner retains its own position and all conflicting occurrences.
        const { report } = candidate;
        if (!report.conflicts) {
          report.conflicts = [];
          for (const key of report.keys) {
            const turn = execution.cooperate();
            if (turn) await turn;
            const category = this.#disjointCategory(key, true);
            if (category && category !== report.category)
              report.conflicts.push([key.term.value, category]);
          }
          report.keys = undefined;
        }
        for (const [iri, category] of report.conflicts) {
          const turn = execution.cooperate();
          if (turn) await turn;
          warnCategoryReuse(output, iri, [category], report.category);
        }
        continue;
      }
      this.#resolveWarning(candidate, output);
    }
    if (count) {
      // Merge backwards so existing diagnostics keep their relative positions
      // without inserting placeholders in the caller's diagnostic array.
      let read = diagnostics.length - 1;
      let write = read + count;
      for (let i = this.#warningCandidates.length - 1; i >= 0; i--) {
        const pause = execution.cooperate();
        if (pause) await pause;
        const { position, warning, followupWarnings } =
          this.#warningCandidates[i];
        if (!warning) continue;
        while (read >= position) {
          const turn = execution.cooperate();
          if (turn) await turn;
          diagnostics[write--] = diagnostics[read--];
        }
        for (let j = (followupWarnings?.length ?? 0) - 1; j >= 0; j--) {
          const turn = execution.cooperate();
          if (turn) await turn;
          diagnostics[write--] = followupWarnings[j];
        }
        diagnostics[write--] = warning;
      }
    }
    // Keep anonymous fallbacks in their established final phase. An earlier
    // or later property-wide recovery supersedes them by canonical predicate.
    for (const candidate of this.#warningCandidates) {
      const pause = execution.cooperate();
      if (pause) await pause;
      if (!candidate.pendingFallback) continue;
      const { predicate, quad } = candidate.event;
      if (!this.#recovered.has(predicate.term.value))
        warnAnnotationFallback(
          diagnostics,
          quad.predicate.value,
          quad.subject.value,
        );
    }
    this.#warningCandidates.length = 0;
  }

  async settle() {
    await this.#projectSubproperties();
    this.#characteristics.clear();
    for (const [{ subject, object }, accepted] of this.#inverses) {
      const pause = this.#input.execution.cooperate();
      if (pause) await pause;
      if (!accepted) continue;
      for (const key of [subject, object]) {
        if (key.term.termType !== "NamedNode") continue;
        this.#warnObjectUse(
          this.#input.diagnostics,
          key.term.value,
          this.#requestedObjectCategory(key),
        );
      }
    }
    this.#inverses.clear();
    if (this.#warningCandidates.length) await this.#publishWarnings();
  }
  async report() {
    await this.#resolve();
    // Keep declaration notices first, then reserve the streamed uses in
    // encounter order before later axiom visits can add warning candidates.
    for (const candidate of this.#earlyCharacteristics ?? []) {
      const pause = this.#input.execution.cooperate();
      if (pause) await pause;
      this.#recordWarning(candidate);
    }
    this.#earlyCharacteristics = undefined;
    this.#declarationsReported = true;
  }
  async #resolve() {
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
    const index = await this.#input.readPropertyEvidence(
      this.#aliases,
      this.#canonical,
    );
    const ranges = await diagnosticRanges(
      index,
      execution,
      ({ termType, value }) =>
        termType === "BlankNode"
          ? this.#blankClasses.has(value)
          : this.#classes.has(value) || this.#legacyClasses.has(value),
      ({ termType, value }) =>
        termType === "BlankNode"
          ? this.#blankDatatypes.has(value)
          : this.#datatypes.has(value),
    );
    if (configuration.collectWarnings) {
      for (const [iri, marker] of this.#legacyProperties) {
        const pause = execution.cooperate();
        if (pause) await pause;
        if (this.#declared(iri)) continue;
        const role = rangeCategory(iri, index, ranges, execution);
        if (role)
          warnRecoveredProperty(diagnostics, iri, role, marker.firstMalformed);
        else if (marker.hasValid) {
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
        return rangeCategory(iri, index, ranges, execution, permitted);
      },
    });
  }
}
