import { compareStructuralValues } from "../internal/collections/structuralComparator.js";
import { OntologyBehaviorContext } from "../internal/behavior/ontologyBehaviorContext.js";
import { normalizeJavaTypedLiteralIfNeeded } from "../internal/model/javaLiteralConstruction.js";
import { trimJavaStringWhitespace } from "../internal/model/javaStringTrim.js";
const factoryBehaviorContexts = new WeakMap();
export const readDataFactoryBehaviorDefinition = (factory) =>
  factoryBehaviorContexts.get(factory)?.behaviorProfileDefinition;

import {
  OWL_NAMESPACE,
  RDFS_NAMESPACE,
  XSD_NAMESPACE,
  RDF_NAMESPACE,
} from "../internal/rdfjs/vocabulary.js";
import { normalizeCardinality } from "../internal/model/cardinality.js";
import {
  isSourcePreservingFactory,
  markSourcePreservingFactory,
  retainSourceArity,
} from "../internal/model/sourceArity.js";
import {
  ANNOTATION_VALUE_KINDS,
  CLASS_EXPRESSION_KINDS,
  DATA_PROPERTY_EXPRESSION_KINDS,
  DATA_RANGE_KINDS,
  ENTITY_KINDS,
  INDIVIDUAL_KINDS,
  OBJECT_PROPERTY_EXPRESSION_KINDS,
  OWLObjectKind,
} from "./kinds.js";
import {
  createOntologyID,
  createStructuralAnnotatedPair,
  createStructuralAnnotatedUnary,
  createStructuralLiteral,
  createStructuralUnary,
  createStructuralRestriction,
  createStructuralCardinality,
  createStructuralPair,
  createStructuralDeclaration,
  IRI,
  isCanonicalStructuralObject,
  normalizeStructuralSet,
  createFactoryStructuralObject,
  isFactoryStructuralObject,
  EMPTY_STRUCTURAL_SET,
  freezeOrderedComponents,
} from "./structural.js";

const OWL_THING_IRI = OWL_NAMESPACE + "Thing";
const RDFS_LITERAL_IRI = RDFS_NAMESPACE + "Literal";
const XSD_STRING_IRI_OBJECT = IRI.create(XSD_NAMESPACE + "string");
const RDF_LANG_STRING_IRI_OBJECT = IRI.create(RDF_NAMESPACE + "langString");
const RDFS_LABEL_IRI_OBJECT = IRI.create(RDFS_NAMESPACE + "label");
const EMPTY_ANNOTATIONS = EMPTY_STRUCTURAL_SET;
const IRI_KINDS = Object.freeze([OWLObjectKind.IRI]);
const DATATYPE_KINDS = Object.freeze([OWLObjectKind.DATATYPE]);
const ANNOTATION_KINDS = Object.freeze([OWLObjectKind.ANNOTATION]);
const ANNOTATION_PROPERTY_KINDS = Object.freeze([
  OWLObjectKind.ANNOTATION_PROPERTY,
]);
const LITERAL_KINDS = Object.freeze([OWLObjectKind.LITERAL]);
const FACET_RESTRICTION_KINDS = Object.freeze([
  OWLObjectKind.FACET_RESTRICTION,
]);
const ANNOTATION_SUBJECT_KINDS = Object.freeze([
  OWLObjectKind.IRI,
  OWLObjectKind.ANONYMOUS_INDIVIDUAL,
]);

const CLASS_EXPRESSION_KIND_SET = new Set(CLASS_EXPRESSION_KINDS);
const DATA_RANGE_KIND_SET = new Set(DATA_RANGE_KINDS);
const INDIVIDUAL_KIND_SET = new Set(INDIVIDUAL_KINDS);
const OBJECT_PROPERTY_EXPRESSION_KIND_SET = new Set(
  OBJECT_PROPERTY_EXPRESSION_KINDS,
);
const DATA_PROPERTY_EXPRESSION_KIND_SET = new Set(
  DATA_PROPERTY_EXPRESSION_KINDS,
);
const ANNOTATION_VALUE_KIND_SET = new Set(ANNOTATION_VALUE_KINDS);
const ANNOTATION_KIND_SET = new Set(ANNOTATION_KINDS);
const ANNOTATION_SUBJECT_KIND_SET = new Set(ANNOTATION_SUBJECT_KINDS);
const kindSets = new WeakMap([
  [CLASS_EXPRESSION_KINDS, CLASS_EXPRESSION_KIND_SET],
  [DATA_RANGE_KINDS, DATA_RANGE_KIND_SET],
  [INDIVIDUAL_KINDS, INDIVIDUAL_KIND_SET],
  [OBJECT_PROPERTY_EXPRESSION_KINDS, OBJECT_PROPERTY_EXPRESSION_KIND_SET],
  [DATA_PROPERTY_EXPRESSION_KINDS, DATA_PROPERTY_EXPRESSION_KIND_SET],
  [ANNOTATION_VALUE_KINDS, ANNOTATION_VALUE_KIND_SET],
  [ANNOTATION_KINDS, ANNOTATION_KIND_SET],
  [ANNOTATION_SUBJECT_KINDS, ANNOTATION_SUBJECT_KIND_SET],
]);

const requireStructural = (value, name) => {
  if (!isCanonicalStructuralObject(value)) {
    throw new TypeError(`${name} must be an OWL structural object`);
  }
  return value;
};

const requireSingleKind = (value, expectedKind, name) => {
  const normalized = requireStructural(value, name);
  if (normalized.kind !== expectedKind) {
    throw new TypeError(`${name} has an invalid OWL structural kind`);
  }
  return normalized;
};

const requireKind = (value, kinds, name) => {
  const normalized = requireStructural(value, name);
  const set = kinds instanceof Set ? kinds : kindSets.get(kinds);
  if (!set) {
    const created = new Set(kinds);
    kindSets.set(kinds, created);
    if (!created.has(normalized.kind)) {
      throw new TypeError(`${name} has an invalid OWL structural kind`);
    }
    return normalized;
  }
  if (!set.has(normalized.kind)) {
    throw new TypeError(`${name} has an invalid OWL structural kind`);
  }
  return normalized;
};

const requireIri = (value, name) =>
  requireSingleKind(value, OWLObjectKind.IRI, name);

const requireStructuralSet = (values, name, minimum) => {
  const normalized = normalizeStructuralSet(values, name);
  if (normalized.length < minimum) {
    throw new RangeError(`${name} requires at least ${minimum} value(s)`);
  }
  return normalized;
};

const requireKindSet = (values, kinds, name, minimum) => {
  const normalized = requireStructuralSet(values, name, minimum);
  if (Array.isArray(kinds) && kinds.length === 1) {
    const expected = kinds[0];
    for (let i = 0; i < normalized.length; i += 1) {
      if (normalized[i].kind !== expected) {
        throw new TypeError(`${name} has an invalid OWL structural kind`);
      }
    }
    return normalized;
  }
  let set = kinds instanceof Set ? kinds : kindSets.get(kinds);
  if (!set) {
    set = new Set(kinds);
    kindSets.set(kinds, set);
  }
  for (let i = 0; i < normalized.length; i += 1) {
    if (!set.has(normalized[i].kind)) {
      throw new TypeError(`${name} has an invalid OWL structural kind`);
    }
  }
  return normalized;
};

const createUnary = (kind, field, value) =>
  createStructuralUnary(kind, field, requireStructural(value, field));

const createRestriction = (kind, property, filler, fillerName = "filler") => {
  const normalizedFiller = requireStructural(filler, fillerName);
  const normalizedProperty = requireStructural(property, "property");
  return createStructuralRestriction(
    kind,
    normalizedProperty,
    normalizedFiller,
    fillerName,
  );
};

const createCardinality = (kind, cardinality, property, filler) => {
  const normalizedCardinality = normalizeCardinality(cardinality);
  const normalizedProperty = requireStructural(property, "property");
  const normalizedFiller =
    filler === undefined ? undefined : requireStructural(filler, "filler");
  return createStructuralCardinality(
    kind,
    normalizedCardinality,
    normalizedProperty,
    normalizedFiller,
    !isFactoryStructuralObject(normalizedFiller) ||
      (kind.startsWith("OWLData")
        ? DATA_RANGE_KIND_SET
        : CLASS_EXPRESSION_KIND_SET
      ).has(normalizedFiller.kind),
  );
};

const normalizeOrdered = (values, name, minimum = 1) => {
  if (!values || typeof values[Symbol.iterator] !== "function") {
    throw new TypeError(`${name} must be iterable`);
  }
  const result = [];
  for (const value of values) {
    result.push(requireStructural(value, name));
  }
  if (result.length < minimum) {
    throw new RangeError(`${name} requires at least ${minimum} value(s)`);
  }
  return freezeOrderedComponents(result);
};

const normalizeOrderedKinds = (values, kinds, name, minimum = 1) => {
  const normalized = normalizeOrdered(values, name, minimum);
  for (const value of normalized) {
    requireKind(value, kinds, name);
  }
  return normalized;
};

const normalizeUnorderedKindsWithRepetitions = (
  values,
  kinds,
  name,
  minimum,
) => {
  const normalized = normalizeOrderedKinds(values, kinds, name, minimum);
  return Object.freeze([...normalized].sort(compareStructuralValues));
};

const normalizeAnnotations = (annotations) =>
  Array.isArray(annotations) &&
  annotations[Symbol.iterator] === Array.prototype[Symbol.iterator] &&
  annotations.length === 0
    ? EMPTY_ANNOTATIONS
    : requireKindSet(annotations, ANNOTATION_KINDS, "annotations", 0);

const createAnnotatedAxiom = (
  kind,
  fields,
  components,
  annotations = EMPTY_ANNOTATIONS,
) => {
  const normalizedAnnotations =
    annotations === EMPTY_ANNOTATIONS
      ? EMPTY_ANNOTATIONS
      : normalizeAnnotations(annotations);
  return createFactoryStructuralObject(
    kind,
    { ...fields, annotations: normalizedAnnotations },
    [...components, normalizedAnnotations],
    { componentsWithoutAnnotations: components },
  );
};

const createUnaryAxiom = (
  kind,
  field,
  value,
  kinds,
  annotations = EMPTY_ANNOTATIONS,
) => {
  const normalized = requireKind(value, kinds, field);
  const normalizedAnnotations =
    annotations === EMPTY_ANNOTATIONS
      ? EMPTY_ANNOTATIONS
      : normalizeAnnotations(annotations);
  return createStructuralAnnotatedUnary(
    kind,
    field,
    normalized,
    normalizedAnnotations,
  );
};

const createBinaryAxiom = (
  kind,
  leftField,
  left,
  leftKinds,
  rightField,
  right,
  rightKinds,
  annotations = EMPTY_ANNOTATIONS,
  normalizeRight,
) => {
  const normalizedLeft = requireKind(left, leftKinds, leftField);
  const normalizedRight = normalizeRight
    ? normalizeRight(right, rightField)
    : requireKind(right, rightKinds, rightField);
  const normalizedAnnotations =
    annotations === EMPTY_ANNOTATIONS
      ? EMPTY_ANNOTATIONS
      : normalizeAnnotations(annotations);
  return createStructuralAnnotatedPair(
    kind,
    leftField,
    normalizedLeft,
    rightField,
    normalizedRight,
    normalizedAnnotations,
  );
};

const createSetConstruct = (
  factory,
  kind,
  field,
  values,
  kinds,
  annotations,
  minimum = 2,
  leadingFields,
) => {
  const original = isSourcePreservingFactory(factory)
    ? normalizeOrdered(values, field, minimum)
    : undefined;
  const normalized = requireKindSet(
    original ?? values,
    kinds,
    field,
    original ? 1 : minimum,
  );
  let object;
  if (leadingFields === undefined) {
    object =
      annotations === undefined
        ? createStructuralUnary(kind, field, normalized)
        : createStructuralAnnotatedUnary(
            kind,
            field,
            normalized,
            annotations === EMPTY_ANNOTATIONS
              ? EMPTY_ANNOTATIONS
              : normalizeAnnotations(annotations),
          );
  } else {
    const fields = { ...leadingFields, [field]: normalized };
    const components = [...Object.values(leadingFields), normalized];
    object =
      annotations === undefined
        ? createFactoryStructuralObject(kind, fields, components)
        : createAnnotatedAxiom(kind, fields, components, annotations);
  }
  return original
    ? retainSourceArity(object, field, original.length, minimum)
    : object;
};

function datatypeRestriction(datatype, facetRestrictions, minimum) {
  const normalizedDatatype = requireSingleKind(
    datatype,
    OWLObjectKind.DATATYPE,
    "datatype",
  );
  const normalizedRestrictions = requireKindSet(
    facetRestrictions,
    FACET_RESTRICTION_KINDS,
    "facetRestrictions",
    minimum,
  );
  return createStructuralPair(
    OWLObjectKind.DATATYPE_RESTRICTION,
    "datatype",
    normalizedDatatype,
    "facetRestrictions",
    normalizedRestrictions,
  );
}

export class OWLDataFactory {
  // UNSUPPORTED(OWLAPI parity): The Java OWLDataFactory overload matrix is not
  // reproduced mechanically. The initial 0.1 package exposes one unambiguous JavaScript signature
  // for each REQUIRED_V1 OWL 2 structural construct, accepts iterables where
  // appropriate, and rejects category-invalid operands. This is the intentional
  // JavaScript API rule in implementation-plan section 14.8; any additional
  // convenience constructor must preserve the same canonical object and update
  // `factory.required-v1-constructors` plus factory.test.js.
  #entities = new Map();
  #iris = new Map();
  #datatypes = new Map();
  #xsdStringDatatype;
  #rdfLangStringDatatype;
  #literalPolicy;
  #behaviorProfileDefinition;

  /** Structural values remain profile-neutral; construction follows this contract. */
  constructor({ behaviorProfileId } = {}) {
    const context = new OntologyBehaviorContext(behaviorProfileId);
    factoryBehaviorContexts.set(this, context);
    this.#behaviorProfileDefinition = context.behaviorProfileDefinition;
    this.#literalPolicy =
      context.behaviorProfileDefinition.literalConstructionPolicy;
  }

  getBehaviorProfileId() {
    return this.#behaviorProfileDefinition.behaviorProfileId;
  }

  #internIri(value, name) {
    const iri = requireIri(value, name);
    if (!isFactoryStructuralObject(iri)) {
      return iri;
    }
    const existing = this.#iris.get(iri.value);
    if (existing) {
      return existing;
    }
    this.#iris.set(iri.value, iri);
    return iri;
  }

  #entity(kind, input) {
    const iri = this.#internIri(input, "iri");
    let entities =
      kind === OWLObjectKind.DATATYPE
        ? this.#datatypes
        : this.#entities.get(kind);
    if (!entities) {
      entities = new Map();
      this.#entities.set(kind, entities);
    }
    let entity = entities.get(iri.value);
    if (!entity) {
      entity = createStructuralUnary(kind, "iri", iri);
      entities.set(iri.value, entity);
    }
    return entity;
  }

  getOWLClass(iri) {
    return this.#entity(OWLObjectKind.CLASS, iri);
  }
  getOWLAnnotationProperty(iri) {
    return this.#entity(OWLObjectKind.ANNOTATION_PROPERTY, iri);
  }
  getOWLDatatype(iri) {
    return this.#entity(OWLObjectKind.DATATYPE, iri);
  }
  getOWLObjectProperty(iri) {
    return this.#entity(OWLObjectKind.OBJECT_PROPERTY, iri);
  }
  getOWLDataProperty(iri) {
    return this.#entity(OWLObjectKind.DATA_PROPERTY, iri);
  }
  getOWLNamedIndividual(iri) {
    return this.#entity(OWLObjectKind.NAMED_INDIVIDUAL, iri);
  }

  getOWLAnonymousIndividual(nodeID, documentScope = "") {
    if (typeof nodeID !== "string" || nodeID.length === 0) {
      throw new TypeError("nodeID must be a non-empty string");
    }
    if (typeof documentScope !== "string") {
      throw new TypeError("documentScope must be a string");
    }
    return createFactoryStructuralObject(
      OWLObjectKind.ANONYMOUS_INDIVIDUAL,
      { documentScope, nodeID },
      [documentScope, nodeID],
    );
  }

  getOWLOntologyID(ontologyIRI, versionIRI) {
    const normalizedOntologyIri =
      ontologyIRI === undefined || ontologyIRI === null
        ? undefined
        : this.#internIri(ontologyIRI, "ontologyIRI");
    const normalizedVersionIri =
      versionIRI === undefined || versionIRI === null
        ? undefined
        : this.#internIri(versionIRI, "versionIRI");
    if (normalizedVersionIri && !normalizedOntologyIri) {
      throw new TypeError("versionIRI requires an ontologyIRI");
    }
    return createOntologyID(normalizedOntologyIri, normalizedVersionIri);
  }

  getOWLImportsDeclaration(iri) {
    const normalizedIri = this.#internIri(iri, "iri");
    return createFactoryStructuralObject(
      OWLObjectKind.IMPORTS_DECLARATION,
      { iri: normalizedIri },
      [normalizedIri],
    );
  }

  getRDFSLabel() {
    return this.getOWLAnnotationProperty(RDFS_LABEL_IRI_OBJECT);
  }

  getOWLLiteral(lexicalForm, languageOrDatatype) {
    if (typeof lexicalForm !== "string") {
      throw new TypeError("lexicalForm must be a string");
    }
    let language = "";
    let datatype;
    const constructionPolicy = this.#literalPolicy;
    if (languageOrDatatype === undefined) {
      datatype = this.#xsdStringDatatype ??= this.getOWLDatatype(
        XSD_STRING_IRI_OBJECT,
      );
    } else if (typeof languageOrDatatype === "string") {
      language = (
        constructionPolicy.trimsLanguageArgument
          ? trimJavaStringWhitespace(languageOrDatatype)
          : languageOrDatatype
      ).toLowerCase();
      datatype = language
        ? (this.#rdfLangStringDatatype ??= this.getOWLDatatype(
            RDF_LANG_STRING_IRI_OBJECT,
          ))
        : (this.#xsdStringDatatype ??= this.getOWLDatatype(
            XSD_STRING_IRI_OBJECT,
          ));
    } else if (languageOrDatatype?.kind === OWLObjectKind.IRI) {
      datatype = this.getOWLDatatype(
        requireIri(languageOrDatatype, "languageOrDatatype"),
      );
    } else {
      datatype = requireKind(
        languageOrDatatype,
        DATATYPE_KINDS,
        "languageOrDatatype",
      );
    }
    if (
      constructionPolicy.normalizesTypedLiterals &&
      typeof languageOrDatatype !== "string"
    ) {
      const normalized = normalizeJavaTypedLiteralIfNeeded(
        lexicalForm,
        datatype.iri.value,
      );
      if (normalized) {
        lexicalForm = normalized.lexicalForm;
        language = normalized.language;
        if (normalized.datatypeIRI !== datatype.iri.value) {
          datatype =
            normalized.datatypeIRI === XSD_NAMESPACE + "string"
              ? (this.#xsdStringDatatype ??= this.getOWLDatatype(
                  XSD_STRING_IRI_OBJECT,
                ))
              : normalized.datatypeIRI === RDF_NAMESPACE + "langString"
                ? (this.#rdfLangStringDatatype ??= this.getOWLDatatype(
                    RDF_LANG_STRING_IRI_OBJECT,
                  ))
                : this.getOWLDatatype(IRI.create(normalized.datatypeIRI));
        }
      }
    }
    const validDatatype =
      !isFactoryStructuralObject(datatype) ||
      (datatype.kind === OWLObjectKind.DATATYPE &&
        (language === "" ||
          datatype.iri.value === RDF_NAMESPACE + "langString"));
    return createStructuralLiteral(
      lexicalForm,
      language,
      datatype,
      validDatatype,
    );
  }

  getOWLAnnotation(property, value, annotations = EMPTY_ANNOTATIONS) {
    const normalizedAnnotations =
      annotations === EMPTY_ANNOTATIONS
        ? EMPTY_ANNOTATIONS
        : normalizeAnnotations(annotations);
    const normalizedProperty = requireKind(
      property,
      ANNOTATION_PROPERTY_KINDS,
      "property",
    );
    const normalizedValue =
      value?.kind === OWLObjectKind.IRI
        ? this.#internIri(value, "value")
        : requireKind(value, ANNOTATION_VALUE_KINDS, "value");
    return createFactoryStructuralObject(
      OWLObjectKind.ANNOTATION,
      {
        annotations: normalizedAnnotations,
        property: normalizedProperty,
        value: normalizedValue,
      },
      [normalizedProperty, normalizedValue, normalizedAnnotations],
    );
  }

  getOWLSubClassOfAxiom(subClass, superClass, annotations = EMPTY_ANNOTATIONS) {
    const normalizedSub = requireKind(
      subClass,
      CLASS_EXPRESSION_KINDS,
      "subClass",
    );
    const normalizedSuper = requireKind(
      superClass,
      CLASS_EXPRESSION_KINDS,
      "superClass",
    );
    const normalizedAnnotations =
      annotations === EMPTY_ANNOTATIONS
        ? EMPTY_ANNOTATIONS
        : normalizeAnnotations(annotations);
    return createStructuralAnnotatedPair(
      OWLObjectKind.SUBCLASS_OF_AXIOM,
      "subClass",
      normalizedSub,
      "superClass",
      normalizedSuper,
      normalizedAnnotations,
    );
  }

  getOWLDeclarationAxiom(entity, annotations = EMPTY_ANNOTATIONS) {
    const normalizedAnnotations =
      annotations === EMPTY_ANNOTATIONS
        ? EMPTY_ANNOTATIONS
        : normalizeAnnotations(annotations);
    const normalizedEntity = requireKind(entity, ENTITY_KINDS, "entity");
    return createStructuralDeclaration(normalizedEntity, normalizedAnnotations);
  }

  getOWLObjectIntersectionOf(operands) {
    return createSetConstruct(
      this,
      OWLObjectKind.OBJECT_INTERSECTION_OF,
      "operands",
      operands,
      CLASS_EXPRESSION_KINDS,
      undefined,
      isSourcePreservingFactory(this)
        ? 2
        : this.#behaviorProfileDefinition.objectBooleanExpressionPolicy
            .minimumDistinctOperands,
    );
  }

  getOWLObjectInverseOf(property) {
    return createUnary(
      OWLObjectKind.OBJECT_INVERSE_OF,
      "inverse",
      requireSingleKind(property, OWLObjectKind.OBJECT_PROPERTY, "property"),
    );
  }

  getOWLObjectUnionOf(operands) {
    return createSetConstruct(
      this,
      OWLObjectKind.OBJECT_UNION_OF,
      "operands",
      operands,
      CLASS_EXPRESSION_KINDS,
      undefined,
      isSourcePreservingFactory(this)
        ? 2
        : this.#behaviorProfileDefinition.objectBooleanExpressionPolicy
            .minimumDistinctOperands,
    );
  }

  getOWLObjectComplementOf(operand) {
    return createUnary(
      OWLObjectKind.OBJECT_COMPLEMENT_OF,
      "operand",
      requireKind(operand, CLASS_EXPRESSION_KINDS, "operand"),
    );
  }

  /** Java permits an empty enumeration; normative OWL 2 requires an operand. */
  getOWLObjectOneOf(individuals) {
    const normalized = requireKindSet(
      individuals,
      INDIVIDUAL_KINDS,
      "individuals",
      this.#behaviorProfileDefinition.individualEnumerationPolicy
        .minimumIndividualCount,
    );
    return createStructuralUnary(
      OWLObjectKind.OBJECT_ONE_OF,
      "individuals",
      normalized,
    );
  }

  getOWLObjectSomeValuesFrom(property, filler) {
    requireKind(property, OBJECT_PROPERTY_EXPRESSION_KINDS, "property");
    requireKind(filler, CLASS_EXPRESSION_KINDS, "filler");
    return createRestriction(
      OWLObjectKind.OBJECT_SOME_VALUES_FROM,
      property,
      filler,
    );
  }

  getOWLObjectAllValuesFrom(property, filler) {
    requireKind(property, OBJECT_PROPERTY_EXPRESSION_KINDS, "property");
    requireKind(filler, CLASS_EXPRESSION_KINDS, "filler");
    return createRestriction(
      OWLObjectKind.OBJECT_ALL_VALUES_FROM,
      property,
      filler,
    );
  }

  getOWLObjectHasValue(property, individual) {
    requireKind(property, OBJECT_PROPERTY_EXPRESSION_KINDS, "property");
    requireKind(individual, INDIVIDUAL_KINDS, "individual");
    return createRestriction(
      OWLObjectKind.OBJECT_HAS_VALUE,
      property,
      individual,
      "individual",
    );
  }

  getOWLObjectHasSelf(property) {
    return createUnary(
      OWLObjectKind.OBJECT_HAS_SELF,
      "property",
      requireKind(property, OBJECT_PROPERTY_EXPRESSION_KINDS, "property"),
    );
  }

  getOWLObjectMinCardinality(cardinality, property, filler) {
    requireKind(property, OBJECT_PROPERTY_EXPRESSION_KINDS, "property");
    const normalizedFiller =
      filler === undefined
        ? this.getOWLClass(IRI.create(OWL_THING_IRI))
        : requireKind(filler, CLASS_EXPRESSION_KINDS, "filler");
    return createCardinality(
      OWLObjectKind.OBJECT_MIN_CARDINALITY,
      cardinality,
      property,
      normalizedFiller,
    );
  }

  getOWLObjectMaxCardinality(cardinality, property, filler) {
    requireKind(property, OBJECT_PROPERTY_EXPRESSION_KINDS, "property");
    const normalizedFiller =
      filler === undefined
        ? this.getOWLClass(IRI.create(OWL_THING_IRI))
        : requireKind(filler, CLASS_EXPRESSION_KINDS, "filler");
    return createCardinality(
      OWLObjectKind.OBJECT_MAX_CARDINALITY,
      cardinality,
      property,
      normalizedFiller,
    );
  }

  getOWLObjectExactCardinality(cardinality, property, filler) {
    requireKind(property, OBJECT_PROPERTY_EXPRESSION_KINDS, "property");
    const normalizedFiller =
      filler === undefined
        ? this.getOWLClass(IRI.create(OWL_THING_IRI))
        : requireKind(filler, CLASS_EXPRESSION_KINDS, "filler");
    return createCardinality(
      OWLObjectKind.OBJECT_EXACT_CARDINALITY,
      cardinality,
      property,
      normalizedFiller,
    );
  }

  getOWLDataSomeValuesFrom(properties, filler) {
    const normalizedProperties = normalizeOrderedKinds(
      properties,
      DATA_PROPERTY_EXPRESSION_KINDS,
      "properties",
    );
    const normalizedFiller = requireKind(filler, DATA_RANGE_KINDS, "filler");
    return createFactoryStructuralObject(
      OWLObjectKind.DATA_SOME_VALUES_FROM,
      { filler: normalizedFiller, properties: normalizedProperties },
      [normalizedProperties, normalizedFiller],
    );
  }

  getOWLDataAllValuesFrom(properties, filler) {
    const normalizedProperties = normalizeOrderedKinds(
      properties,
      DATA_PROPERTY_EXPRESSION_KINDS,
      "properties",
    );
    const normalizedFiller = requireKind(filler, DATA_RANGE_KINDS, "filler");
    return createFactoryStructuralObject(
      OWLObjectKind.DATA_ALL_VALUES_FROM,
      { filler: normalizedFiller, properties: normalizedProperties },
      [normalizedProperties, normalizedFiller],
    );
  }

  getOWLDataHasValue(property, value) {
    requireKind(property, DATA_PROPERTY_EXPRESSION_KINDS, "property");
    requireSingleKind(value, OWLObjectKind.LITERAL, "value");
    return createRestriction(
      OWLObjectKind.DATA_HAS_VALUE,
      property,
      value,
      "value",
    );
  }

  getOWLDataMinCardinality(cardinality, property, filler) {
    requireKind(property, DATA_PROPERTY_EXPRESSION_KINDS, "property");
    const normalizedFiller =
      filler === undefined
        ? this.getOWLDatatype(IRI.create(RDFS_LITERAL_IRI))
        : requireKind(filler, DATA_RANGE_KINDS, "filler");
    return createCardinality(
      OWLObjectKind.DATA_MIN_CARDINALITY,
      cardinality,
      property,
      normalizedFiller,
    );
  }

  getOWLDataMaxCardinality(cardinality, property, filler) {
    requireKind(property, DATA_PROPERTY_EXPRESSION_KINDS, "property");
    const normalizedFiller =
      filler === undefined
        ? this.getOWLDatatype(IRI.create(RDFS_LITERAL_IRI))
        : requireKind(filler, DATA_RANGE_KINDS, "filler");
    return createCardinality(
      OWLObjectKind.DATA_MAX_CARDINALITY,
      cardinality,
      property,
      normalizedFiller,
    );
  }

  getOWLDataExactCardinality(cardinality, property, filler) {
    requireKind(property, DATA_PROPERTY_EXPRESSION_KINDS, "property");
    const normalizedFiller =
      filler === undefined
        ? this.getOWLDatatype(IRI.create(RDFS_LITERAL_IRI))
        : requireKind(filler, DATA_RANGE_KINDS, "filler");
    return createCardinality(
      OWLObjectKind.DATA_EXACT_CARDINALITY,
      cardinality,
      property,
      normalizedFiller,
    );
  }

  getOWLDataIntersectionOf(operands) {
    return createSetConstruct(
      this,
      OWLObjectKind.DATA_INTERSECTION_OF,
      "operands",
      operands,
      DATA_RANGE_KIND_SET,
    );
  }

  getOWLDataUnionOf(operands) {
    return createSetConstruct(
      this,
      OWLObjectKind.DATA_UNION_OF,
      "operands",
      operands,
      DATA_RANGE_KIND_SET,
    );
  }

  getOWLDataComplementOf(operand) {
    return createUnary(
      OWLObjectKind.DATA_COMPLEMENT_OF,
      "operand",
      requireKind(operand, DATA_RANGE_KIND_SET, "operand"),
    );
  }

  getOWLDataOneOf(values) {
    const normalized = requireKindSet(values, LITERAL_KINDS, "values", 1);
    return createStructuralUnary(
      OWLObjectKind.DATA_ONE_OF,
      "values",
      normalized,
    );
  }

  getOWLFacetRestriction(facet, value) {
    const normalizedFacet = this.#internIri(facet, "facet");
    const normalizedValue = requireSingleKind(
      value,
      OWLObjectKind.LITERAL,
      "value",
    );
    return createStructuralPair(
      OWLObjectKind.FACET_RESTRICTION,
      "facet",
      normalizedFacet,
      "value",
      normalizedValue,
    );
  }

  getOWLDatatypeRestriction(datatype, facetRestrictions) {
    return datatypeRestriction(datatype, facetRestrictions, 1);
  }

  getOWLEquivalentClassesAxiom(classExpressions, annotations = []) {
    return createSetConstruct(
      this,
      OWLObjectKind.EQUIVALENT_CLASSES_AXIOM,
      "classExpressions",
      classExpressions,
      CLASS_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLDisjointClassesAxiom(classExpressions, annotations = []) {
    return createSetConstruct(
      this,
      OWLObjectKind.DISJOINT_CLASSES_AXIOM,
      "classExpressions",
      classExpressions,
      CLASS_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLDisjointUnionAxiom(owlClass, classExpressions, annotations = []) {
    const normalizedClass = requireSingleKind(
      owlClass,
      OWLObjectKind.CLASS,
      "owlClass",
    );
    return createSetConstruct(
      this,
      OWLObjectKind.DISJOINT_UNION_AXIOM,
      "classExpressions",
      classExpressions,
      CLASS_EXPRESSION_KINDS,
      annotations,
      2,
      { owlClass: normalizedClass },
    );
  }

  getOWLSubObjectPropertyOfAxiom(subProperty, superProperty, annotations = []) {
    return createBinaryAxiom(
      OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM,
      "subProperty",
      subProperty,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      "superProperty",
      superProperty,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLSubPropertyChainOfAxiom(chain, superProperty, annotations = []) {
    const normalizedChain = normalizeOrderedKinds(
      chain,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      "chain",
      2,
    );
    const normalizedSuperProperty = requireKind(
      superProperty,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      "superProperty",
    );
    return createAnnotatedAxiom(
      OWLObjectKind.SUB_PROPERTY_CHAIN_AXIOM,
      { chain: normalizedChain, superProperty: normalizedSuperProperty },
      [normalizedChain, normalizedSuperProperty],
      annotations,
    );
  }

  getOWLEquivalentObjectPropertiesAxiom(properties, annotations = []) {
    return createSetConstruct(
      this,
      OWLObjectKind.EQUIVALENT_OBJECT_PROPERTIES_AXIOM,
      "properties",
      properties,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLDisjointObjectPropertiesAxiom(properties, annotations = []) {
    return createSetConstruct(
      this,
      OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM,
      "properties",
      properties,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLObjectPropertyDomainAxiom(property, domain, annotations = []) {
    return createBinaryAxiom(
      OWLObjectKind.OBJECT_PROPERTY_DOMAIN_AXIOM,
      "property",
      property,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      "domain",
      domain,
      CLASS_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLObjectPropertyRangeAxiom(property, range, annotations = []) {
    return createBinaryAxiom(
      OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM,
      "property",
      property,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      "range",
      range,
      CLASS_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLInverseObjectPropertiesAxiom(first, second, annotations = []) {
    const properties = normalizeUnorderedKindsWithRepetitions(
      [first, second],
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      "properties",
      2,
    );
    return createAnnotatedAxiom(
      OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM,
      { properties },
      [properties],
      annotations,
    );
  }

  getOWLFunctionalObjectPropertyAxiom(property, annotations = []) {
    return createUnaryAxiom(
      OWLObjectKind.FUNCTIONAL_OBJECT_PROPERTY_AXIOM,
      "property",
      property,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLInverseFunctionalObjectPropertyAxiom(property, annotations = []) {
    return createUnaryAxiom(
      OWLObjectKind.INVERSE_FUNCTIONAL_OBJECT_PROPERTY_AXIOM,
      "property",
      property,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLReflexiveObjectPropertyAxiom(property, annotations = []) {
    return createUnaryAxiom(
      OWLObjectKind.REFLEXIVE_OBJECT_PROPERTY_AXIOM,
      "property",
      property,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLIrreflexiveObjectPropertyAxiom(property, annotations = []) {
    return createUnaryAxiom(
      OWLObjectKind.IRREFLEXIVE_OBJECT_PROPERTY_AXIOM,
      "property",
      property,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLSymmetricObjectPropertyAxiom(property, annotations = []) {
    return createUnaryAxiom(
      OWLObjectKind.SYMMETRIC_OBJECT_PROPERTY_AXIOM,
      "property",
      property,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLAsymmetricObjectPropertyAxiom(property, annotations = []) {
    return createUnaryAxiom(
      OWLObjectKind.ASYMMETRIC_OBJECT_PROPERTY_AXIOM,
      "property",
      property,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLTransitiveObjectPropertyAxiom(property, annotations = []) {
    return createUnaryAxiom(
      OWLObjectKind.TRANSITIVE_OBJECT_PROPERTY_AXIOM,
      "property",
      property,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLSubDataPropertyOfAxiom(subProperty, superProperty, annotations = []) {
    return createBinaryAxiom(
      OWLObjectKind.SUB_DATA_PROPERTY_AXIOM,
      "subProperty",
      subProperty,
      DATA_PROPERTY_EXPRESSION_KINDS,
      "superProperty",
      superProperty,
      DATA_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLEquivalentDataPropertiesAxiom(properties, annotations = []) {
    return createSetConstruct(
      this,
      OWLObjectKind.EQUIVALENT_DATA_PROPERTIES_AXIOM,
      "properties",
      properties,
      DATA_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLDisjointDataPropertiesAxiom(properties, annotations = []) {
    return createSetConstruct(
      this,
      OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM,
      "properties",
      properties,
      DATA_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLDataPropertyDomainAxiom(property, domain, annotations = []) {
    return createBinaryAxiom(
      OWLObjectKind.DATA_PROPERTY_DOMAIN_AXIOM,
      "property",
      property,
      DATA_PROPERTY_EXPRESSION_KINDS,
      "domain",
      domain,
      CLASS_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLDataPropertyRangeAxiom(property, range, annotations = []) {
    return createBinaryAxiom(
      OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM,
      "property",
      property,
      DATA_PROPERTY_EXPRESSION_KINDS,
      "range",
      range,
      DATA_RANGE_KINDS,
      annotations,
    );
  }

  getOWLFunctionalDataPropertyAxiom(property, annotations = []) {
    return createUnaryAxiom(
      OWLObjectKind.FUNCTIONAL_DATA_PROPERTY_AXIOM,
      "property",
      property,
      DATA_PROPERTY_EXPRESSION_KINDS,
      annotations,
    );
  }

  getOWLDatatypeDefinitionAxiom(datatype, dataRange, annotations = []) {
    return createBinaryAxiom(
      OWLObjectKind.DATATYPE_DEFINITION_AXIOM,
      "datatype",
      datatype,
      DATATYPE_KINDS,
      "dataRange",
      dataRange,
      DATA_RANGE_KINDS,
      annotations,
    );
  }

  getOWLHasKeyAxiom(
    classExpression,
    objectProperties,
    dataProperties,
    annotations = [],
  ) {
    const normalizedClassExpression = requireKind(
      classExpression,
      CLASS_EXPRESSION_KINDS,
      "classExpression",
    );
    const normalizedObjectProperties = requireKindSet(
      objectProperties,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      "objectProperties",
      0,
    );
    const normalizedDataProperties = requireKindSet(
      dataProperties,
      DATA_PROPERTY_EXPRESSION_KINDS,
      "dataProperties",
      0,
    );
    if (
      normalizedObjectProperties.length + normalizedDataProperties.length ===
        0 &&
      !readDataFactoryBehaviorDefinition(this).rdfReconstructionPolicy
        .allowsEmptyHasKey
    ) {
      throw new RangeError("OWLHasKeyAxiom requires at least one property");
    }
    return createAnnotatedAxiom(
      OWLObjectKind.HAS_KEY_AXIOM,
      {
        classExpression: normalizedClassExpression,
        dataProperties: normalizedDataProperties,
        objectProperties: normalizedObjectProperties,
      },
      [
        normalizedClassExpression,
        normalizedObjectProperties,
        normalizedDataProperties,
      ],
      annotations,
    );
  }

  getOWLSameIndividualAxiom(individuals, annotations = []) {
    return createSetConstruct(
      this,
      OWLObjectKind.SAME_INDIVIDUAL_AXIOM,
      "individuals",
      individuals,
      INDIVIDUAL_KINDS,
      annotations,
    );
  }

  getOWLDifferentIndividualsAxiom(individuals, annotations = []) {
    return createSetConstruct(
      this,
      OWLObjectKind.DIFFERENT_INDIVIDUALS_AXIOM,
      "individuals",
      individuals,
      INDIVIDUAL_KINDS,
      annotations,
    );
  }

  getOWLClassAssertionAxiom(classExpression, individual, annotations = []) {
    return createBinaryAxiom(
      OWLObjectKind.CLASS_ASSERTION_AXIOM,
      "classExpression",
      classExpression,
      CLASS_EXPRESSION_KINDS,
      "individual",
      individual,
      INDIVIDUAL_KINDS,
      annotations,
    );
  }

  getOWLObjectPropertyAssertionAxiom(
    property,
    subject,
    object,
    annotations = [],
  ) {
    return this.#createPropertyAssertion(
      OWLObjectKind.OBJECT_PROPERTY_ASSERTION_AXIOM,
      property,
      subject,
      object,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      INDIVIDUAL_KINDS,
      INDIVIDUAL_KINDS,
      annotations,
    );
  }

  getOWLNegativeObjectPropertyAssertionAxiom(
    property,
    subject,
    object,
    annotations = [],
  ) {
    return this.#createPropertyAssertion(
      OWLObjectKind.NEGATIVE_OBJECT_PROPERTY_ASSERTION_AXIOM,
      property,
      subject,
      object,
      OBJECT_PROPERTY_EXPRESSION_KINDS,
      INDIVIDUAL_KINDS,
      INDIVIDUAL_KINDS,
      annotations,
    );
  }

  getOWLDataPropertyAssertionAxiom(property, subject, value, annotations = []) {
    return this.#createPropertyAssertion(
      OWLObjectKind.DATA_PROPERTY_ASSERTION_AXIOM,
      property,
      subject,
      value,
      DATA_PROPERTY_EXPRESSION_KINDS,
      INDIVIDUAL_KINDS,
      LITERAL_KINDS,
      annotations,
    );
  }

  getOWLNegativeDataPropertyAssertionAxiom(
    property,
    subject,
    value,
    annotations = [],
  ) {
    return this.#createPropertyAssertion(
      OWLObjectKind.NEGATIVE_DATA_PROPERTY_ASSERTION_AXIOM,
      property,
      subject,
      value,
      DATA_PROPERTY_EXPRESSION_KINDS,
      INDIVIDUAL_KINDS,
      LITERAL_KINDS,
      annotations,
    );
  }

  getOWLAnnotationAssertionAxiom(
    property,
    subject,
    value,
    annotations = EMPTY_ANNOTATIONS,
  ) {
    return this.#createPropertyAssertion(
      OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
      property,
      subject,
      value,
      ANNOTATION_PROPERTY_KINDS,
      ANNOTATION_SUBJECT_KINDS,
      ANNOTATION_VALUE_KINDS,
      annotations,
    );
  }

  getOWLSubAnnotationPropertyOfAxiom(
    subProperty,
    superProperty,
    annotations = [],
  ) {
    return createBinaryAxiom(
      OWLObjectKind.SUB_ANNOTATION_PROPERTY_AXIOM,
      "subProperty",
      subProperty,
      ANNOTATION_PROPERTY_KINDS,
      "superProperty",
      superProperty,
      ANNOTATION_PROPERTY_KINDS,
      annotations,
    );
  }

  getOWLAnnotationPropertyDomainAxiom(property, domain, annotations = []) {
    return createBinaryAxiom(
      OWLObjectKind.ANNOTATION_PROPERTY_DOMAIN_AXIOM,
      "property",
      property,
      ANNOTATION_PROPERTY_KINDS,
      "domain",
      domain,
      IRI_KINDS,
      annotations,
      (value, name) => this.#internIri(value, name),
    );
  }

  getOWLAnnotationPropertyRangeAxiom(property, range, annotations = []) {
    return createBinaryAxiom(
      OWLObjectKind.ANNOTATION_PROPERTY_RANGE_AXIOM,
      "property",
      property,
      ANNOTATION_PROPERTY_KINDS,
      "range",
      range,
      IRI_KINDS,
      annotations,
      (value, name) => this.#internIri(value, name),
    );
  }

  #createPropertyAssertion(
    kind,
    property,
    subject,
    value,
    propertyKinds,
    subjectKinds,
    valueKinds,
    annotations,
  ) {
    const normalizedProperty = requireKind(property, propertyKinds, "property");
    const normalizedSubject =
      subject?.kind === OWLObjectKind.IRI &&
      subjectKinds.includes(OWLObjectKind.IRI)
        ? this.#internIri(subject, "subject")
        : requireKind(subject, subjectKinds, "subject");
    const normalizedValue =
      value?.kind === OWLObjectKind.IRI &&
      valueKinds.includes(OWLObjectKind.IRI)
        ? this.#internIri(value, "value")
        : requireKind(value, valueKinds, "value");
    return createAnnotatedAxiom(
      kind,
      {
        property: normalizedProperty,
        subject: normalizedSubject,
        value: normalizedValue,
      },
      [normalizedProperty, normalizedSubject, normalizedValue],
      annotations,
    );
  }
}

// Only the private Java reader can establish that another list consumed
// every selected facet. This model cannot be written as an empty RDF list.
const exhaustedFacetRestrictions = new WeakSet();
export function createJavaExhaustedFacetRestriction(factory, datatype) {
  if (
    Object.getPrototypeOf(factory) !== OWLDataFactory.prototype ||
    Object.hasOwn(factory, "getOWLDatatypeRestriction")
  )
    throw new TypeError("Exhausted facets require the package OWLDataFactory");
  const value = datatypeRestriction(datatype, [], 0);
  exhaustedFacetRestrictions.add(value);
  return value;
}

export const isJavaExhaustedFacetRestriction = (value) =>
  exhaustedFacetRestrictions.has(value);

// Private parser seam. Preservation is selected by loader policy, never by
// changing the caller's factory or the default constructor contract.
export const createSourcePreservingDataFactory = (factory) => {
  if (Object.getPrototypeOf(factory) !== OWLDataFactory.prototype) {
    throw new TypeError(
      "Source preservation requires the package OWLDataFactory",
    );
  }
  return markSourcePreservingFactory(
    new OWLDataFactory({
      behaviorProfileId:
        readDataFactoryBehaviorDefinition(factory).behaviorProfileId,
    }),
  );
};

// The private Java reader validates physical list cells before discarding
// literal members. Preserve the actual list arity without fabricating a
// second data operand or changing the public factory minimum.
export const createJavaFilteredDataBoolean = (
  factory,
  kind,
  operands,
  physicalCount,
) => {
  if (
    Object.getPrototypeOf(factory) !== OWLDataFactory.prototype ||
    (kind !== OWLObjectKind.DATA_INTERSECTION_OF &&
      kind !== OWLObjectKind.DATA_UNION_OF) ||
    !Number.isSafeInteger(physicalCount) ||
    physicalCount < 2 ||
    !Array.isArray(operands) ||
    operands.length >= physicalCount
  )
    throw new TypeError("Invalid source for a filtered Java data Boolean");
  return retainSourceArity(
    createSetConstruct(
      factory,
      kind,
      "operands",
      operands,
      DATA_RANGE_KIND_SET,
      undefined,
      1,
    ),
    "operands",
    physicalCount,
    2,
  );
};
