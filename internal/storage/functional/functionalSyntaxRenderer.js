import { parseIri } from "@hyperjump/uri";
import { parse as parseLanguageTag } from "bcp-47";
import { defaultDocumentStoragePolicy } from "../../behavior/ontologyBehaviorContext.js";
import { utf8Length } from "../../utf8Length.js";
import {
  OWLOntologyStorageError,
  ResourceLimitError,
} from "../../../io/errors.js";
import { OWLObjectKind } from "../../../model/kinds.js";
import { snapshotAxioms, sortedStructuralValues } from "../snapshotValues.js";
import { chunksOf } from "../../parsing/rdf/streamPrimitives.js";
import { collectStorageText } from "../storageFailureOutput.js";
import { XSD_NAMESPACE } from "../../rdfjs/vocabulary.js";
import {
  minimumTwoSetFields,
  repeatSingleton,
} from "../../model/setConstructs.js";

const notRepresentable = (message) => {
  throw new OWLOntologyStorageError(message, {
    reason: "ONTOLOGY_NOT_REPRESENTABLE",
  });
};

const fragmentLength = 8192;

function* textFragments(text) {
  if (text.length <= fragmentLength) yield text;
  else yield* chunksOf(text, fragmentLength);
}

function* fragments(part) {
  if (typeof part === "string") {
    yield* textFragments(part);
    return;
  }
  const stack = [{ parts: [part], index: 0, separator: "" }];
  while (stack.length) {
    const group = stack.at(-1);
    if (group.index === group.parts.length) {
      stack.pop();
      continue;
    }
    if (group.index && group.separator) yield group.separator;
    const child = group.parts[group.index++];
    if (typeof child === "string") yield* textFragments(child);
    else if (child.parts)
      stack.push({ parts: child.parts, index: 0, separator: child.separator });
    else yield* child;
  }
}

// Finish all grammar and value validation before exposing the first bytes of
// an axiom. Large children retain their immutable source and are expanded only
// as the consumer reads them.
function joined(parts, separator = "") {
  let length = Math.max(0, parts.length - 1) * separator.length;
  for (const part of parts) {
    if (typeof part !== "string") return { parts, separator };
    length += part.length;
    if (length > fragmentLength) return { parts, separator };
  }
  return parts.join(separator);
}

const application = (name, values) =>
  joined([name + "(", joined(values, " "), ")"]);

const fullIri = (iri) => {
  // RFC 3987 IRI includes fragments; absolute-IRI specifically excludes them.
  // Validate, never normalize: lexical IRI identity is part of OWL structure.
  if (typeof iri.value !== "string" || !iri.value.isWellFormed()) {
    notRepresentable("Functional Syntax requires a well-formed full IRI");
  }
  try {
    parseIri(iri.value);
  } catch {
    notRepresentable("Functional Syntax requires a well-formed full IRI");
  }
  return joined(["<", iri.value, ">"]);
};

const escapedLexical = (text) =>
  text.replaceAll("\\", "\\\\").replaceAll('"', '\\"');

function quotedLiteral(lexical) {
  if (lexical.length <= fragmentLength)
    return '"' + escapedLexical(lexical) + '"';
  return {
    *[Symbol.iterator]() {
      yield '"';
      for (const slice of chunksOf(lexical, fragmentLength))
        yield escapedLexical(slice);
      yield '"';
    },
  };
}

const renderLiteral = (literal, render, _labels, { forceXsdString }) => {
  const { lexicalForm, language } = literal;
  if (typeof lexicalForm !== "string" || !lexicalForm.isWellFormed()) {
    notRepresentable("A literal must contain well-formed Unicode characters");
  }
  // W3C OWL 2 quotedString escapes only quote and backslash. JSON escaping
  // would change the value of literal tabs and line breaks on OWL reload.
  const quoted = quotedLiteral(lexicalForm);
  if (typeof language !== "string")
    notRepresentable("Invalid literal language");
  if (!language)
    return !forceXsdString &&
      literal.datatype.iri.value === `${XSD_NAMESPACE}string`
      ? quoted
      : joined([quoted, "^^", render(literal.datatype)]);
  let invalid = false;
  const parsed = parseLanguageTag(language, {
    normalize: false,
    forgiving: false,
    warning() {
      invalid = true;
    },
  });
  // OWL names the BCP 47 langtag production, not the separate privateuse or
  // irregular grandfathered alternatives. Regular grandfathered tags already
  // satisfy langtag and must retain their original spelling.
  if (invalid || !(parsed.language || parsed.regular)) {
    notRepresentable("The literal language does not match BCP 47 langtag");
  }
  return joined([quoted, "@", language]);
};

const renderFields = (object, fields, render) =>
  fields.flatMap((field) => {
    const value =
      minimumTwoSetFields.get(object.kind) === field
        ? repeatSingleton(object[field])
        : object[field];
    return Array.isArray(value) ? value.map(render) : [render(value)];
  });

const form =
  (name, fields, annotated = false) =>
  (object, render) => {
    const values = annotated ? object.annotations.map(render) : [];
    for (const value of renderFields(object, fields, render))
      values.push(value);
    return application(name, values);
  };

const cardinality = (name) => (object, render) =>
  application(name, [
    String(object.cardinality),
    render(object.property),
    render(object.filler),
  ]);

const entityNames = Object.freeze({
  [OWLObjectKind.CLASS]: "Class",
  [OWLObjectKind.DATATYPE]: "Datatype",
  [OWLObjectKind.OBJECT_PROPERTY]: "ObjectProperty",
  [OWLObjectKind.DATA_PROPERTY]: "DataProperty",
  [OWLObjectKind.ANNOTATION_PROPERTY]: "AnnotationProperty",
  [OWLObjectKind.NAMED_INDIVIDUAL]: "NamedIndividual",
});
const entity = (object, render) => render(object.iri);

// Explicit OWL grammar production mappings: a future model kind cannot become
// accidentally supported through a kind-name transformation or a fallback.
const renderers = Object.freeze({
  [OWLObjectKind.IRI]: fullIri,
  [OWLObjectKind.LITERAL]: renderLiteral,
  [OWLObjectKind.ANONYMOUS_INDIVIDUAL]: (object, _render, labels) => {
    const key = object.structuralKey();
    if (!labels.has(key)) labels.set(key, `_:genid${labels.size}`);
    return labels.get(key);
  },
  [OWLObjectKind.ANNOTATION]: form("Annotation", ["property", "value"], true),
  [OWLObjectKind.IMPORTS_DECLARATION]: form("Import", ["iri"]),
  [OWLObjectKind.ONTOLOGY_ID]: (object, render) =>
    joined(
      [object.ontologyIRI, object.versionIRI]
        .filter((value) => value !== undefined)
        .map(render),
      " ",
    ),
  [OWLObjectKind.CLASS]: entity,
  [OWLObjectKind.DATATYPE]: entity,
  [OWLObjectKind.OBJECT_PROPERTY]: entity,
  [OWLObjectKind.DATA_PROPERTY]: entity,
  [OWLObjectKind.ANNOTATION_PROPERTY]: entity,
  [OWLObjectKind.NAMED_INDIVIDUAL]: entity,
  [OWLObjectKind.OBJECT_INVERSE_OF]: form("ObjectInverseOf", ["inverse"]),
  [OWLObjectKind.OBJECT_INTERSECTION_OF]: form("ObjectIntersectionOf", [
    "operands",
  ]),
  [OWLObjectKind.OBJECT_UNION_OF]: form("ObjectUnionOf", ["operands"]),
  [OWLObjectKind.OBJECT_COMPLEMENT_OF]: form("ObjectComplementOf", ["operand"]),
  [OWLObjectKind.OBJECT_ONE_OF]: form("ObjectOneOf", ["individuals"]),
  [OWLObjectKind.OBJECT_SOME_VALUES_FROM]: form("ObjectSomeValuesFrom", [
    "property",
    "filler",
  ]),
  [OWLObjectKind.OBJECT_ALL_VALUES_FROM]: form("ObjectAllValuesFrom", [
    "property",
    "filler",
  ]),
  [OWLObjectKind.OBJECT_HAS_VALUE]: form("ObjectHasValue", [
    "property",
    "individual",
  ]),
  [OWLObjectKind.OBJECT_HAS_SELF]: form("ObjectHasSelf", ["property"]),
  [OWLObjectKind.OBJECT_MIN_CARDINALITY]: cardinality("ObjectMinCardinality"),
  [OWLObjectKind.OBJECT_MAX_CARDINALITY]: cardinality("ObjectMaxCardinality"),
  [OWLObjectKind.OBJECT_EXACT_CARDINALITY]: cardinality(
    "ObjectExactCardinality",
  ),
  [OWLObjectKind.DATA_SOME_VALUES_FROM]: form("DataSomeValuesFrom", [
    "properties",
    "filler",
  ]),
  [OWLObjectKind.DATA_ALL_VALUES_FROM]: form("DataAllValuesFrom", [
    "properties",
    "filler",
  ]),
  [OWLObjectKind.DATA_HAS_VALUE]: form("DataHasValue", ["property", "value"]),
  [OWLObjectKind.DATA_MIN_CARDINALITY]: cardinality("DataMinCardinality"),
  [OWLObjectKind.DATA_MAX_CARDINALITY]: cardinality("DataMaxCardinality"),
  [OWLObjectKind.DATA_EXACT_CARDINALITY]: cardinality("DataExactCardinality"),
  [OWLObjectKind.DATA_INTERSECTION_OF]: form("DataIntersectionOf", [
    "operands",
  ]),
  [OWLObjectKind.DATA_UNION_OF]: form("DataUnionOf", ["operands"]),
  [OWLObjectKind.DATA_COMPLEMENT_OF]: form("DataComplementOf", ["operand"]),
  [OWLObjectKind.DATA_ONE_OF]: form("DataOneOf", ["values"]),
  [OWLObjectKind.DATATYPE_RESTRICTION]: form("DatatypeRestriction", [
    "datatype",
    "facetRestrictions",
  ]),
  [OWLObjectKind.FACET_RESTRICTION]: (object, render) =>
    joined([render(object.facet), render(object.value)], " "),
  [OWLObjectKind.DECLARATION_AXIOM]: (object, render) => {
    const name = entityNames[object.entity.kind];
    if (!name) notRepresentable("A declaration requires an OWL entity");
    return application("Declaration", [
      ...object.annotations.map(render),
      application(name, [render(object.entity)]),
    ]);
  },
  [OWLObjectKind.SUBCLASS_OF_AXIOM]: form(
    "SubClassOf",
    ["subClass", "superClass"],
    true,
  ),
  [OWLObjectKind.EQUIVALENT_CLASSES_AXIOM]: form(
    "EquivalentClasses",
    ["classExpressions"],
    true,
  ),
  [OWLObjectKind.DISJOINT_CLASSES_AXIOM]: form(
    "DisjointClasses",
    ["classExpressions"],
    true,
  ),
  [OWLObjectKind.DISJOINT_UNION_AXIOM]: form(
    "DisjointUnion",
    ["owlClass", "classExpressions"],
    true,
  ),
  [OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM]: form(
    "SubObjectPropertyOf",
    ["subProperty", "superProperty"],
    true,
  ),
  [OWLObjectKind.SUB_PROPERTY_CHAIN_AXIOM]: (object, render) =>
    application("SubObjectPropertyOf", [
      ...object.annotations.map(render),
      application("ObjectPropertyChain", object.chain.map(render)),
      render(object.superProperty),
    ]),
  [OWLObjectKind.EQUIVALENT_OBJECT_PROPERTIES_AXIOM]: form(
    "EquivalentObjectProperties",
    ["properties"],
    true,
  ),
  [OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM]: form(
    "DisjointObjectProperties",
    ["properties"],
    true,
  ),
  [OWLObjectKind.OBJECT_PROPERTY_DOMAIN_AXIOM]: form(
    "ObjectPropertyDomain",
    ["property", "domain"],
    true,
  ),
  [OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM]: form(
    "ObjectPropertyRange",
    ["property", "range"],
    true,
  ),
  [OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM]: form(
    "InverseObjectProperties",
    ["properties"],
    true,
  ),
  [OWLObjectKind.FUNCTIONAL_OBJECT_PROPERTY_AXIOM]: form(
    "FunctionalObjectProperty",
    ["property"],
    true,
  ),
  [OWLObjectKind.INVERSE_FUNCTIONAL_OBJECT_PROPERTY_AXIOM]: form(
    "InverseFunctionalObjectProperty",
    ["property"],
    true,
  ),
  [OWLObjectKind.REFLEXIVE_OBJECT_PROPERTY_AXIOM]: form(
    "ReflexiveObjectProperty",
    ["property"],
    true,
  ),
  [OWLObjectKind.IRREFLEXIVE_OBJECT_PROPERTY_AXIOM]: form(
    "IrreflexiveObjectProperty",
    ["property"],
    true,
  ),
  [OWLObjectKind.SYMMETRIC_OBJECT_PROPERTY_AXIOM]: form(
    "SymmetricObjectProperty",
    ["property"],
    true,
  ),
  [OWLObjectKind.ASYMMETRIC_OBJECT_PROPERTY_AXIOM]: form(
    "AsymmetricObjectProperty",
    ["property"],
    true,
  ),
  [OWLObjectKind.TRANSITIVE_OBJECT_PROPERTY_AXIOM]: form(
    "TransitiveObjectProperty",
    ["property"],
    true,
  ),
  [OWLObjectKind.SUB_DATA_PROPERTY_AXIOM]: form(
    "SubDataPropertyOf",
    ["subProperty", "superProperty"],
    true,
  ),
  [OWLObjectKind.EQUIVALENT_DATA_PROPERTIES_AXIOM]: form(
    "EquivalentDataProperties",
    ["properties"],
    true,
  ),
  [OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM]: form(
    "DisjointDataProperties",
    ["properties"],
    true,
  ),
  [OWLObjectKind.DATA_PROPERTY_DOMAIN_AXIOM]: form(
    "DataPropertyDomain",
    ["property", "domain"],
    true,
  ),
  [OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM]: form(
    "DataPropertyRange",
    ["property", "range"],
    true,
  ),
  [OWLObjectKind.FUNCTIONAL_DATA_PROPERTY_AXIOM]: form(
    "FunctionalDataProperty",
    ["property"],
    true,
  ),
  [OWLObjectKind.DATATYPE_DEFINITION_AXIOM]: form(
    "DatatypeDefinition",
    ["datatype", "dataRange"],
    true,
  ),
  [OWLObjectKind.HAS_KEY_AXIOM]: (object, render) =>
    application("HasKey", [
      ...object.annotations.map(render),
      render(object.classExpression),
      application("", object.objectProperties.map(render)),
      application("", object.dataProperties.map(render)),
    ]),
  [OWLObjectKind.SAME_INDIVIDUAL_AXIOM]: form(
    "SameIndividual",
    ["individuals"],
    true,
  ),
  [OWLObjectKind.DIFFERENT_INDIVIDUALS_AXIOM]: form(
    "DifferentIndividuals",
    ["individuals"],
    true,
  ),
  [OWLObjectKind.CLASS_ASSERTION_AXIOM]: form(
    "ClassAssertion",
    ["classExpression", "individual"],
    true,
  ),
  [OWLObjectKind.OBJECT_PROPERTY_ASSERTION_AXIOM]: form(
    "ObjectPropertyAssertion",
    ["property", "subject", "value"],
    true,
  ),
  [OWLObjectKind.NEGATIVE_OBJECT_PROPERTY_ASSERTION_AXIOM]: form(
    "NegativeObjectPropertyAssertion",
    ["property", "subject", "value"],
    true,
  ),
  [OWLObjectKind.DATA_PROPERTY_ASSERTION_AXIOM]: form(
    "DataPropertyAssertion",
    ["property", "subject", "value"],
    true,
  ),
  [OWLObjectKind.NEGATIVE_DATA_PROPERTY_ASSERTION_AXIOM]: form(
    "NegativeDataPropertyAssertion",
    ["property", "subject", "value"],
    true,
  ),
  [OWLObjectKind.ANNOTATION_ASSERTION_AXIOM]: form(
    "AnnotationAssertion",
    ["property", "subject", "value"],
    true,
  ),
  [OWLObjectKind.SUB_ANNOTATION_PROPERTY_AXIOM]: form(
    "SubAnnotationPropertyOf",
    ["subProperty", "superProperty"],
    true,
  ),
  [OWLObjectKind.ANNOTATION_PROPERTY_DOMAIN_AXIOM]: form(
    "AnnotationPropertyDomain",
    ["property", "domain"],
    true,
  ),
  [OWLObjectKind.ANNOTATION_PROPERTY_RANGE_AXIOM]: form(
    "AnnotationPropertyRange",
    ["property", "range"],
    true,
  ),
});

const swrlRenderers = Object.freeze({
  ...renderers,
  [OWLObjectKind.SWRL_VARIABLE]: form("Variable", ["iri"]),
  [OWLObjectKind.SWRL_CLASS_ATOM]: form("ClassAtom", ["predicate", "argument"]),
  [OWLObjectKind.SWRL_SAME_INDIVIDUAL_ATOM]: form("SameIndividualAtom", [
    "firstArgument",
    "secondArgument",
  ]),
  [OWLObjectKind.SWRL_DIFFERENT_INDIVIDUALS_ATOM]: form(
    "DifferentIndividualsAtom",
    ["firstArgument", "secondArgument"],
  ),
  [OWLObjectKind.SWRL_OBJECT_PROPERTY_ATOM]: form("ObjectPropertyAtom", [
    "predicate",
    "firstArgument",
    "secondArgument",
  ]),
  [OWLObjectKind.SWRL_RULE]: (rule, render) =>
    application("DLSafeRule", [
      ...rule.annotations.map(render),
      application("Body", rule.body.map(render)),
      application("Head", rule.head.map(render)),
    ]),
});

export const FUNCTIONAL_SYNTAX_RENDERER_KINDS = Object.freeze(
  Object.keys(renderers),
);

/** Render the captured ontology, validating structural depth before each production. */
function* documentFragments(
  snapshot,
  { forceXsdString, supportsScopedSwrl, storagePolicy },
) {
  const labels = new Map();
  const handlers = supportsScopedSwrl ? swrlRenderers : renderers;
  const dispatch = (object, renderChild) => {
    if (!object || !Object.hasOwn(handlers, object.kind))
      notRepresentable(
        "No Functional Syntax rendering for structural kind " + object?.kind,
      );
    return handlers[object.kind](object, renderChild, labels, {
      forceXsdString,
    });
  };
  // Choose once: Java's unbounded policy needs no recursive accounting.
  const unbounded = (object) => dispatch(object, unbounded);
  const bounded = (object, depth, parentAnnotations) => {
    if (depth > storagePolicy.maxStructureDepth)
      throw new ResourceLimitError(
        "Functional Syntax output depth limit exceeded",
        { resource: "outputDepth", limit: storagePolicy.maxStructureDepth },
      );
    const annotations =
      parentAnnotations + Number(object?.kind === OWLObjectKind.ANNOTATION);
    if (annotations > storagePolicy.maxAnnotationDepth)
      throw new ResourceLimitError(
        "Functional Syntax annotation depth limit exceeded",
        {
          resource: "annotationDepth",
          limit: storagePolicy.maxAnnotationDepth,
        },
      );
    return dispatch(object, (child) => bounded(child, depth + 1, annotations));
  };
  const render =
    storagePolicy.maxStructureDepth === Infinity &&
    storagePolicy.maxAnnotationDepth === Infinity
      ? unbounded
      : bounded;
  yield* fragments(
    joined(["Ontology(", render(snapshot.ontologyID, 1, 0), "\n"]),
  );
  for (const values of [
    snapshot.authoredImportDeclarations,
    snapshot.directOntologyAnnotations,
    snapshotAxioms(snapshot),
  ]) {
    for (const value of sortedStructuralValues(values))
      yield* fragments(joined([render(value, 2, 0), "\n"]));
  }
  yield ")\n";
}

/** Charge exactly the encoded document fragments shared by both target types. */
export function* renderFunctionalSyntaxChunks(
  snapshot,
  {
    forceXsdString = true,
    supportsScopedSwrl = false,
    storagePolicy = defaultDocumentStoragePolicy,
  } = {},
) {
  const parts = documentFragments(snapshot, {
    forceXsdString,
    supportsScopedSwrl,
    storagePolicy,
  });
  if (storagePolicy.maxOutputBytes === Infinity) {
    yield* parts;
    return;
  }
  let bytes = 0;
  for (const part of parts) {
    bytes += utf8Length(part);
    if (bytes > storagePolicy.maxOutputBytes)
      throw new ResourceLimitError(
        "Functional Syntax output byte limit exceeded",
        { resource: "outputBytes", limit: storagePolicy.maxOutputBytes },
      );
    yield part;
  }
}

export const renderFunctionalSyntax = (snapshot, options) =>
  collectStorageText(renderFunctionalSyntaxChunks(snapshot, options));
