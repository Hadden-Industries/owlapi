import {
  OWLSyntaxError,
  ResourceLimitError,
  UnsupportedConstructError,
} from "../../io/errors.js";
import {
  CooperativeTurn,
  monotonicNow,
  runCooperativeSteps,
} from "../eventLoopTurn.js";
import { abortReason } from "../loading/awaitAbortableOperation.js";
import {
  RDFParserMetaData,
  RDFOntologyHeaderStatus,
} from "../../io/rdfParserMetaData.js";
import {
  OWLDataFactory,
  createJavaExhaustedFacetRestriction,
  createJavaFilteredDataBoolean,
  createSourcePreservingDataFactory,
  readDataFactoryBehaviorDefinition,
} from "../../model/owlDataFactory.js";
import { OWLObjectKind } from "../../model/kinds.js";
import { OWLOntology } from "../../model/owlOntology.js";
import { OWLOntologyLoaderConfiguration } from "../../model/owlOntologyLoaderConfiguration.js";
import { IRI, StructuralSet } from "../../model/structural.js";
import { normalizeCardinality } from "../model/cardinality.js";
import { isNativeStructuralValue } from "../collections/structuralProjection.js";
import {
  createSwrlRdfRuleBuilder,
  swrlClassAtom,
  swrlDifferentIndividualsAtom,
  swrlObjectPropertyAtom,
  swrlSameIndividualAtom,
  swrlVariable,
} from "../model/swrl.js";
import { OntologyBuildBuffer } from "../model/ontologyBuildBuffer.js";
import { StructuralAxiomSet } from "../model/axiomSemantics.js";
import { requireTwoDistinctBooleanOperands } from "../model/setConstructs.js";
import {
  OntologyBehaviorContext,
  usesJavaRdfHandlerOrder,
} from "../behavior/ontologyBehaviorContext.js";
import {
  discoverJavaDocument,
  guardedFactory,
  JavaRdfTraversal,
  hasNativeFactoryOperation,
} from "./javaRdfTraversal.js";
import { compareHeaders } from "./javaRdfHeaders.js";
import { JavaRdfAxiomAdmission } from "./javaRdfAxiomAdmission.js";
import { javaIntegerLexicalForm, javaSynonym } from "./javaRdfVocabulary.js";
import { isRestrictionOperand, isScopedListHead } from "./javaRdfPending.js";
import { createJavaSubjectView } from "./javaRdfSubjectView.js";
import {
  projectListAxiom,
  recoverListTerminator,
  requireSingleTriple,
} from "./javaRdfLists.js";
import { javaTraversalEnabled } from "../behavior/javaRdfTraversal.js";
import { ncNameSuffix } from "../parsing/xml/xmlNames.js";
import {
  readSourceStatementCount,
  readSourceSyntax,
} from "../rdfjs/sourceStatementCount.js";
import { snapshotQuadSourceLocation } from "../rdfjs/statementSourceLocation.js";
import { documentBlankNodeName } from "../rdfjs/dataModel.js";
import {
  createRdfDocumentIdentifier,
  rdfDataFactory,
} from "../rdfjs/environment.js";
import { createRdfReadView } from "./rdfReadView.js";
import {
  createRepeatedClassExpressionReader,
  createRepeatedClassExpressionEligibility,
  repeatedClassExpression,
} from "./repeatedClassExpression.js";
import { createPreserveRoleListReader } from "./preserveRoleList.js";
import { selectPreserveRoles } from "./preserveRoleSelection.js";
import {
  RoleProofIndex,
  RoleRuleWorklist,
  roleEvidenceKey,
} from "./roleProofIndex.js";
import {
  selectOntologyGraph,
  selectJavaOntologyGraph,
} from "../rdfjs/graphPolicy.js";
import { isCompactRdfGraph } from "../rdfjs/compactRdfGraph.js";
import {
  BUILT_IN_ANNOTATION_PROPERTIES,
  BUILT_IN_DATA_PROPERTIES,
  BUILT_IN_OBJECT_PROPERTIES,
  OWL1_OBJECT_PROPERTY_TYPES,
  OWL_BUILT_IN_DATATYPES,
  OWL_NAMESPACE,
  OWL_VOCABULARY,
  RDF_NAMESPACE,
  RDF_VOCABULARY,
  RDFS_NAMESPACE,
  RDFS_VOCABULARY,
  XSD_NAMESPACE,
  SWRL_NAMESPACE,
  SWRL_VOCABULARY as SWRL,
  isSwrlStructuralProperty,
} from "../rdfjs/vocabulary.js";

// Cooperative calls between clock reads. A row costs well under a microsecond
// to a few microseconds, so the reads stay sub-millisecond apart.
const COOPERATIVE_CLOCK_STRIDE = 128;
const CHECK_INTERVAL = 512;
const UNCONDITIONAL_ROLE_SUPPORT = Object.freeze([""]);
const JAVA_CLASS_SHAPES = [
  OWL_VOCABULARY.intersectionOf,
  OWL_VOCABULARY.unionOf,
  OWL_VOCABULARY.complementOf,
  OWL_VOCABULARY.oneOf,
  OWL_VOCABULARY.onProperties,
  OWL_VOCABULARY.onProperty,
];
const JAVA_RESTRICTION_PROOF_FIELDS = [
  OWL_VOCABULARY.someValuesFrom,
  OWL_VOCABULARY.allValuesFrom,
  OWL_VOCABULARY.hasValue,
  OWL_VOCABULARY.hasSelf,
  OWL_VOCABULARY.minCardinality,
  OWL_VOCABULARY.maxCardinality,
  OWL_VOCABULARY.cardinality,
  OWL_VOCABULARY.minQualifiedCardinality,
  OWL_VOCABULARY.maxQualifiedCardinality,
  OWL_VOCABULARY.qualifiedCardinality,
];
const JAVA_CARDINALITY_QUALIFIERS = [
  OWL_VOCABULARY.onClass,
  OWL_VOCABULARY.onDataRange,
];
const JAVA_DATA_SHAPES = [
  OWL_VOCABULARY.intersectionOf,
  OWL_VOCABULARY.unionOf,
  OWL_VOCABULARY.datatypeComplementOf,
  OWL_VOCABULARY.complementOf,
  OWL_VOCABULARY.oneOf,
  OWL_VOCABULARY.onDatatype,
];
const isXsdDatatype = (term) =>
  term.termType === "NamedNode" && term.value.startsWith(XSD_NAMESPACE);

// A map entry identifies the one agreed value, or null after a conflict.
// Later observations cannot turn a disagreement back into a unique value.
function recordConsensus(choices, key, value) {
  if (!choices.has(key)) choices.set(key, value);
  else if (choices.get(key) !== value) choices.set(key, null);
}

// Resolve the strongest available set of proposals against one snapshot.
// Specific restrictions can be woken by a new filler. Let them settle
// before a domain, range or weaker grouped use can choose the same role.
async function resolveRoleWaves(nodes, execution, apply, supported) {
  const ranges = new Set(),
    singles = new Set(),
    components = new Set(),
    links = new Set(),
    forward = new Set(),
    reverse = new Set();
  // A range fixes the kind of its target. A domain only establishes a
  // class, so apply it after specific uses but before grouped guesses.
  const levels = [components, ranges, singles, links, forward, reverse];
  const wake = (node) => {
    if (!node.role) return;
    for (const edge of node.consumers) {
      execution.checkEach();
      if (edge.done || (edge.preference && edge.preference !== node.role))
        continue;
      if (edge.rule) (edge.forward ? forward : reverse).add(edge);
      else if (edge.component) components.add(edge);
      else if (edge.use.fillers) singles.add(edge);
      else if (edge.use.predicate.value === RDFS_VOCABULARY.range)
        ranges.add(edge);
      else links.add(edge);
    }
  };
  for (const index of nodes)
    for (const node of index.values()) {
      execution.checkEach();
      wake(node);
    }
  for (;;) {
    const pending = levels.find((level) => level.size);
    if (!pending) return;
    const proposals = new Map(),
      accepted = new Set();
    for (const edge of pending) {
      const yielded = execution.cooperate();
      if (yielded) await yielded;
      const inputs = edge.rule ? [] : undefined;
      let choice;
      for (const node of edge.from) {
        execution.checkEach();
        if (!node.role || (edge.preference && node.role !== edge.preference))
          continue;
        const role = edge.domain ? OWL_VOCABULARY.ObjectProperty : node.role;
        if (choice && choice !== role) {
          choice = null;
          break;
        }
        choice = role;
        if (inputs)
          inputs.push(
            node.role === OWL_VOCABULARY.DatatypeProperty
              ? node.data
              : node.object,
          );
      }
      edge.done = true;
      if (!choice) continue;
      if (inputs) {
        edge.inputs = inputs;
        edge.role = choice;
      }
      for (const node of edge.to) {
        execution.checkEach();

        if (
          !edge.domain &&
          node.role !== undefined &&
          !(node.role && edge.rule && node.specific)
        )
          continue;
        if (!proposals.has(node)) proposals.set(node, { choice, claims: [] });
        const decision = proposals.get(node);
        if (decision.choice !== choice) decision.choice = null;
        decision.claims.push(edge);
      }
    }
    pending.clear();
    for (const [node, { choice, claims }] of proposals) {
      execution.checkEach();
      // An existing role can retain extra support only if the entire
      // incoming group agrees. Domain and equivalence statements may
      // independently establish both class and datatype evidence.
      if (node.role !== undefined && node.role !== choice && pending !== links)
        continue;
      if (!choice && pending !== links) continue;
      for (const edge of claims) {
        execution.checkEach();
        // A hold cannot hide an opposing claim from consensus. It only
        // prevents a dependent group from restoring the withdrawn role.
        if (
          edge.forward &&
          node.held &&
          node.held.role !== choice &&
          (!edge.preference || node.held.withdrawn.has(edge.rule))
        )
          continue;
        if (edge.rule) edge.accepted.push(node.term);
        accepted.add(edge);
      }
    }
    // A component or link may have conflicting evidence outside the
    // restriction graph. The original rule must prove the transfer before
    // it can block a different path. Equal-strength conflicts stay open
    // for the next projection of independent evidence.
    // A domain applies even to a provisional filler. Resolve those
    // assertions together before transferring an equivalent term's role.
    if (pending === links) {
      const domains = new Set();
      for (const edge of accepted) {
        execution.checkEach();
        if (edge.domain) {
          accepted.delete(edge);
          domains.add(edge);
        }
      }
      apply(domains);
    }
    apply(accepted);
    const refresh = new Set();
    for (const [node, { choice, claims }] of proposals) {
      execution.checkEach();
      const confirmed = (fact) =>
        supported(fact) &&
        claims.some((edge) => {
          execution.checkEach();
          return edge.outputs?.has(fact);
        });
      if (node.role !== undefined) {
        // A newly confirmed forward proof can give a specific use an
        // alternative premise without changing the filler's category.
        // Re-evaluate the installed siblings once, in a separate batch.
        if (
          pending === forward &&
          choice &&
          node.role === choice &&
          !node.refreshed &&
          confirmed(
            choice === OWL_VOCABULARY.DatatypeProperty
              ? node.data
              : node.object,
          )
        ) {
          node.refreshed = true;
          for (const consumer of node.consumers) {
            execution.checkEach();
            if (consumer.use?.fillers) refresh.add(consumer);
          }
        }
        continue;
      }
      if (pending === links && !choice) {
        const data = confirmed(node.data),
          cls = confirmed(node.object);
        if (!data && !cls) continue;
        node.role =
          data === cls
            ? null
            : data
              ? OWL_VOCABULARY.DatatypeProperty
              : OWL_VOCABULARY.ObjectProperty;
      } else {
        if (
          choice &&
          !confirmed(
            choice === OWL_VOCABULARY.DatatypeProperty
              ? node.data
              : node.object,
          )
        )
          continue;
        node.role = choice;
      }
      node.specific = pending === singles;
      wake(node);
    }
    if (refresh.size) apply(refresh, true);
  }
}

const DECLARATION_CONSTRUCTORS = new Map([
  [OWL_VOCABULARY.AnnotationProperty, "getOWLAnnotationProperty"],
  [OWL_VOCABULARY.Class, "getOWLClass"],
  [OWL_VOCABULARY.DataRange, "getOWLDatatype"],
  [OWL_VOCABULARY.DatatypeProperty, "getOWLDataProperty"],
  [OWL_VOCABULARY.NamedIndividual, "getOWLNamedIndividual"],
  [OWL_VOCABULARY.ObjectProperty, "getOWLObjectProperty"],
  [OWL_VOCABULARY.OntologyProperty, "getOWLAnnotationProperty"],
  [RDFS_VOCABULARY.Datatype, "getOWLDatatype"],
]);
const SUBJECT_TERM_TYPES = new Set(["BlankNode", "NamedNode"]);
// OWLRDFConsumer 5.5.1 stores these resource-valued operands separately
// from its assertion triples, even for named subjects and declared predicates.
const JAVA_RESTRICTION_OPERANDS = new Set([
  OWL_VOCABULARY.onProperty,
  OWL_VOCABULARY.someValuesFrom,
  OWL_VOCABULARY.allValuesFrom,
  OWL_VOCABULARY.onClass,
  OWL_VOCABULARY.onDataRange,
]);

// OWLAPI 5.5.1 IRI.hashCode adds the namespace and NCName string hashes.
// The resource handler traverses HashMap buckets using the spread hash.
// Only chain members need this ordering, never normative or preserve roles.
/* eslint-disable no-bitwise -- Match Java's 32-bit IRI hash and HashMap bucket calculation. */
function javaResourceBucket(iri, capacity, execution) {
  const split = iri.length - (ncNameSuffix(iri)?.length ?? 0);
  let namespace = 0;
  let part = 0;
  for (let n = 0; n < iri.length; n++) {
    if (n === split) {
      namespace = part;
      part = 0;
    }
    if (n % CHECK_INTERVAL === 0) execution.check();
    part = (Math.imul(part, 31) + iri.charCodeAt(n)) | 0;
  }
  const hash = (namespace + part) | 0;
  return (hash ^ (hash >>> 16)) & (capacity - 1);
}
/* eslint-enable no-bitwise */
const OMIT_TYPED_MEMBER = Symbol("omitted typed list member");
// OWLFacet.values() in the 5.5.1 RDF consumer. Parsing preserves the
// authored constraint even when a datatype profile disallows that facet.
const JAVA_RDF_FACETS = [
  ...[
    "length",
    "minLength",
    "maxLength",
    "pattern",
    "minInclusive",
    "minExclusive",
    "maxInclusive",
    "maxExclusive",
    "totalDigits",
    "fractionDigits",
  ].map((name) => XSD_NAMESPACE + name),
  RDF_NAMESPACE + "langRange",
];
// OWLAPI 5.5.1's XSDVocabulary supplements the OWL datatype map in
// compatible RDF dispatch. Its gMonthYear spelling is intentional.
const JAVA_RDF_DATATYPES = new Set([
  ...OWL_BUILT_IN_DATATYPES,
  RDFS_VOCABULARY.Literal,
  ...[
    "anyType",
    "anySimpleType",
    "QName",
    "NOTATION",
    "NMTOKENS",
    "ID",
    "IDREF",
    "IDREFS",
    "ENTITY",
    "ENTITIES",
    "duration",
    "time",
    "date",
    "gYearMonth",
    "gYear",
    "gMonthYear",
    "gDay",
    "gMonth",
  ].map((name) => XSD_NAMESPACE + name),
]);
const NAMED_NODE_TERM_TYPES = new Set(["NamedNode"]);
import { ENTITY_DECLARATION_TYPES } from "./entityDeclarations.js";
const ENTITY_KIND_BY_ROLE = new Map(
  Object.entries(ENTITY_DECLARATION_TYPES).map(([kind, role]) => [role, kind]),
);
const RDF_ROLE_BY_ENTITY_KIND = new Map(
  [...ENTITY_KIND_BY_ROLE].map(([role, kind]) => [kind, role]),
);
import {
  LEGACY_RDFS_PROPERTY,
  OBJECT_ONLY_CHARACTERISTICS,
  PropertyEvidence,
  collectRangeSiblings,
  rangeEvidence,
  owlSignificant,
  warnAnnotationFallback,
  warnClassRange,
  warnCategoryReuse,
  recoverableAnnotation,
  resolvePropertyCategories,
  warnRecoveredClass,
  warnRecoveredProperty,
  warnUndeclaredAnnotation,
} from "./propertyCategoryPunning.js";
const DECLARATION_TYPE_VALUES = [
  ...DECLARATION_CONSTRUCTORS.keys(),
  ...OWL1_OBJECT_PROPERTY_TYPES,
  RDF_VOCABULARY.Property,
  SWRL.Variable,
  SWRL.Imp,
];
const REIFICATION_TYPE_VALUES = [
  OWL_VOCABULARY.Annotation,
  OWL_VOCABULARY.Axiom,
];
const REDUNDANT_OWL1_TYPE_VALUES = [
  RDFS_VOCABULARY.Class,
  RDF_VOCABULARY.Property,
  RDF_VOCABULARY.List,
];
const RANGE_AND_CHARACTERISTIC_TYPE_VALUES = [
  ...OBJECT_ONLY_CHARACTERISTICS,
  OWL_VOCABULARY.Class,
  RDFS_VOCABULARY.Class,
  RDFS_VOCABULARY.Datatype,
];
const INDEXED_TYPE_VALUES = new Set([
  ...DECLARATION_TYPE_VALUES,
  ...REIFICATION_TYPE_VALUES,
  ...REDUNDANT_OWL1_TYPE_VALUES,
  ...RANGE_AND_CHARACTERISTIC_TYPE_VALUES,
  OWL_VOCABULARY.AllDifferent,
  OWL_VOCABULARY.NegativePropertyAssertion,
  OWL_VOCABULARY.Ontology,
  LEGACY_RDFS_PROPERTY,
]);
const RDF_AXIOM_NODE_TYPES = new Set([
  OWL_VOCABULARY.AllDifferent,
  OWL_VOCABULARY.AllDisjointClasses,
  OWL_VOCABULARY.AllDisjointProperties,
  OWL_VOCABULARY.Annotation,
  OWL_VOCABULARY.Axiom,
  OWL_VOCABULARY.NegativePropertyAssertion,
]);
// Passes that read only these predicates select their statements from the
// predicate index in provider order, instead of decoding every statement.
const CLASS_AXIOM_PREDICATES = Object.freeze([
  RDFS_VOCABULARY.subClassOf,
  OWL_VOCABULARY.equivalentClass,
  OWL_VOCABULARY.disjointWith,
  OWL_VOCABULARY.disjointUnionOf,
  OWL_VOCABULARY.complementOf,
  OWL_VOCABULARY.intersectionOf,
  OWL_VOCABULARY.oneOf,
  OWL_VOCABULARY.unionOf,
]);
const PROPERTY_AXIOM_PREDICATES = Object.freeze([
  RDFS_VOCABULARY.subPropertyOf,
  RDFS_VOCABULARY.domain,
  RDFS_VOCABULARY.range,
  OWL_VOCABULARY.propertyChainAxiom,
  OWL_VOCABULARY.equivalentProperty,
  OWL_VOCABULARY.propertyDisjointWith,
  OWL_VOCABULARY.inverseOf,
]);
const JAVA_NON_DOMAIN_PREDICATES = PROPERTY_AXIOM_PREDICATES.filter(
  (predicate) => predicate !== RDFS_VOCABULARY.domain,
);
const TYPE_PREDICATES = Object.freeze([RDF_VOCABULARY.type]);
const classExpressionAxiomPredicates = new Set([
  RDFS_VOCABULARY.subClassOf,
  RDFS_VOCABULARY.domain,
  RDFS_VOCABULARY.range,
  OWL_VOCABULARY.equivalentClass,
]);
function warnDetachedSubclassAnnotation(diagnostics, source) {
  diagnostics.push({
    code: "RDF_DETACHED_SUBCLASS_ANNOTATION",
    message:
      "A repeated restriction was matched to its asserted subclass axiom",
    severity: "warning",
    subject: source.value,
  });
}
function warnRepeatedClassAnnotation(diagnostics, source, predicate) {
  diagnostics.push({
    code: "RDF_REPEATED_CLASS_EXPRESSION_ANNOTATION",
    message: "A repeated class expression was matched to its asserted axiom",
    severity: "warning",
    subject: source.value,
    predicate: predicate.value,
  });
}
// OWLRDFConsumer.getErrorEntity numbers recovered error IRIs across managers.
let javaParseErrorNumber = 0;
const NON_ASSERTION_TYPES = new Set([
  ...RDF_AXIOM_NODE_TYPES,
  OWL_VOCABULARY.AnnotationProperty,
  OWL_VOCABULARY.AsymmetricProperty,
  OWL_VOCABULARY.Class,
  OWL_VOCABULARY.DatatypeProperty,
  OWL_VOCABULARY.FunctionalProperty,
  OWL_VOCABULARY.InverseFunctionalProperty,
  OWL_VOCABULARY.IrreflexiveProperty,
  OWL_VOCABULARY.NamedIndividual,
  OWL_VOCABULARY.ObjectProperty,
  OWL_VOCABULARY.Ontology,
  OWL_VOCABULARY.ReflexiveProperty,
  OWL_VOCABULARY.Restriction,
  OWL_VOCABULARY.SymmetricProperty,
  OWL_VOCABULARY.TransitiveProperty,
  // These type entities rather than assert membership in a class.
  RDF_VOCABULARY.Property,
  RDFS_VOCABULARY.Class,
  RDFS_VOCABULARY.Datatype,
]);

const isAssertionType = (iri) =>
  !NON_ASSERTION_TYPES.has(iri) && !DECLARATION_CONSTRUCTORS.has(iri);
const OBJECT_TERM_TYPES = new Set(["BlankNode", "Literal", "NamedNode"]);
import { RDF_GRAPH_TERM_TYPES } from "../rdfjs/termPolicy.js";
const GRAPH_TERM_TYPES = new Set(RDF_GRAPH_TERM_TYPES);
import { INTEGER_DATATYPE_BOUNDS } from "../model/integerDatatypeBounds.js";
const XSD_INTEGER_DATATYPE_BOUNDS = new Map(
  INTEGER_DATATYPE_BOUNDS.map(([name, minimum, maximum]) => [
    `${XSD_NAMESPACE}${name}`,
    {
      ...(minimum !== null ? { minimum: BigInt(minimum) } : {}),
      ...(maximum !== null ? { maximum: BigInt(maximum) } : {}),
    },
  ]),
);
const XSD_FLOATING_DATATYPES = new Set([
  `${XSD_NAMESPACE}double`,
  `${XSD_NAMESPACE}float`,
]);
const INTEGER_LEXICAL_PATTERN = /^[+-]?[0-9]+$/u;
const DECIMAL_LEXICAL_PATTERN = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/u;
const FLOATING_LEXICAL_PATTERN =
  /^[+-]?(?:(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)$/u;

let nextRoleProofScope = 0n;

const integerValueOfLiteral = (term, preserve = false) => {
  if (term.termType !== "Literal") {
    return undefined;
  }
  const datatype = term.datatype.value;
  const lexicalForm = term.value.trim();
  if (preserve && lexicalForm !== term.value) return undefined;
  const bounds = XSD_INTEGER_DATATYPE_BOUNDS.get(datatype);
  if (bounds) {
    if (!INTEGER_LEXICAL_PATTERN.test(lexicalForm)) {
      return undefined;
    }
    const unsignedLexicalForm = lexicalForm.startsWith("+")
      ? lexicalForm.slice(1)
      : lexicalForm;
    const value = BigInt(unsignedLexicalForm);
    if (
      (bounds.minimum !== undefined && value < bounds.minimum) ||
      (bounds.maximum !== undefined && value > bounds.maximum)
    ) {
      return undefined;
    }
    return value;
  }
  if (datatype === `${XSD_NAMESPACE}decimal`) {
    const match = DECIMAL_LEXICAL_PATTERN.exec(lexicalForm);
    if (!match) {
      return undefined;
    }
    const fraction = match[3] ?? match[4] ?? "";
    if (/[^0]/u.test(fraction)) {
      return undefined;
    }
    const magnitude = BigInt(match[2] || "0");
    return match[1] === "-" ? -magnitude : magnitude;
  }
  if (preserve && datatype === `${OWL_NAMESPACE}rational`) {
    const match = /^([+-]?[0-9]+)\/([0-9]+)$/u.exec(lexicalForm);
    if (!match || !/[1-9]/u.test(match[2])) return undefined;
    const numerator = BigInt(match[1]),
      denominator = BigInt(match[2]);
    return numerator % denominator === 0n ? numerator / denominator : undefined;
  }
  if (!preserve && XSD_FLOATING_DATATYPES.has(datatype)) {
    if (!FLOATING_LEXICAL_PATTERN.test(lexicalForm)) {
      return undefined;
    }
    const parsed = Number(lexicalForm);
    const value =
      datatype === `${XSD_NAMESPACE}float` ? Math.fround(parsed) : parsed;
    return Number.isFinite(value) && Number.isInteger(value)
      ? value
      : undefined;
  }
  return undefined;
};

const normalizeConfiguration = (configuration) =>
  configuration instanceof OWLOntologyLoaderConfiguration
    ? configuration
    : new OWLOntologyLoaderConfiguration(configuration);

const termKeyParts = (term) => {
  if (!term || typeof term.termType !== "string") {
    throw new TypeError("RDF values must implement the RDF/JS Term contract");
  }
  if (term.termType === "Literal") {
    return [
      term.termType,
      term.value,
      term.language,
      term.direction ?? "",
      term.datatype?.termType,
      term.datatype?.value,
    ];
  }
  return [term.termType, term.value];
};

const termKey = (term) => JSON.stringify(termKeyParts(term));

// Consumption is private value equality. Encode the four admitted term tuples
// once, rather than JSON-encoding four keys and then escaping those keys again.
// Public source handles and role-proof identifiers retain quadKey's encoding.
const consumptionKey = (quad) =>
  JSON.stringify([
    termKeyParts(quad.subject),
    termKeyParts(quad.predicate),
    termKeyParts(quad.object),
    termKeyParts(quad.graph),
  ]);

function constructorOccurrenceMatches(left, right) {
  return (
    left.subject.equals(right.subject) &&
    left.predicate.equals(right.predicate) &&
    left.object.equals(right.object) &&
    left.graph.equals(right.graph)
  );
}

function constructorInputsAgree(live, authored, execution, origin) {
  if (live.length !== authored.length) return false;
  if (!live.length) return true;
  if (live.length === 1)
    return constructorOccurrenceMatches(
      origin ? origin(live[0]) : live[0],
      origin ? origin(authored[0]) : authored[0],
    );
  const counts = new Map();
  for (const row of authored) {
    execution.checkEach();
    const key = consumptionKey(origin ? origin(row) : row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const row of live) {
    execution.checkEach();
    const key = consumptionKey(origin ? origin(row) : row);
    const remaining = counts.get(key);
    if (!remaining) return false;
    counts.set(key, remaining - 1);
  }
  return true;
}

const isRestrictionTypeRow = ({ object }) =>
  object.termType === "NamedNode" &&
  object.value === OWL_VOCABULARY.Restriction;

const quadKey = (quad) =>
  JSON.stringify([
    termKey(quad.subject),
    termKey(quad.predicate),
    termKey(quad.object),
    termKey(quad.graph),
  ]);

const tripleKey = (subject, predicate, object) =>
  JSON.stringify([termKey(subject), termKey(predicate), termKey(object)]);

const rdfTermDescriptor = (term) => {
  const descriptor = {
    termType: term.termType,
    value: term.value,
  };
  if (term.termType === "Literal") {
    descriptor.datatype = Object.freeze({
      termType: term.datatype.termType,
      value: term.datatype.value,
    });
    if (term.direction) {
      descriptor.direction = term.direction;
    }
    descriptor.language = term.language;
  }
  return Object.freeze(descriptor);
};

const reconstructionInputSourceLocations = async (
  sourceDataset,
  sourceLocatedStatements,
  graphSelection,
  execution,
) => {
  const locationsByTriple = new Map();
  if (sourceLocatedStatements.length === 0) {
    return locationsByTriple;
  }

  const selectedGraphKey = termKey(graphSelection.selectedGraph);
  const occurrenceCountByTriple = graphSelection.merged ? new Map() : undefined;
  let observed = 0;
  for (const statement of sourceLocatedStatements) {
    if (graphSelection.merged || statement.graphKey === selectedGraphKey) {
      locationsByTriple.set(statement.tripleKey, statement.sourceLocation);
      occurrenceCountByTriple?.set(statement.tripleKey, 0);
    }
    observed += 1;
    if (observed % CHECK_INTERVAL === 0) {
      const yielded = execution.cooperateBatch();
      if (yielded) await yielded;
    }
  }
  if (!graphSelection.merged || locationsByTriple.size === 0) {
    execution.check();
    return locationsByTriple;
  }

  observed = 0;
  for (const currentQuad of sourceDataset) {
    const key = tripleKey(
      currentQuad.subject,
      currentQuad.predicate,
      currentQuad.object,
    );
    if (occurrenceCountByTriple.has(key)) {
      occurrenceCountByTriple.set(key, occurrenceCountByTriple.get(key) + 1);
    }
    observed += 1;
    if (observed % CHECK_INTERVAL === 0) {
      const yielded = execution.cooperateBatch();
      if (yielded) await yielded;
    }
  }
  observed = 0;
  for (const [key, occurrenceCount] of occurrenceCountByTriple) {
    if (occurrenceCount !== 1) {
      locationsByTriple.delete(key);
    }
    observed += 1;
    if (observed % CHECK_INTERVAL === 0) {
      const yielded = execution.cooperateBatch();
      if (yielded) await yielded;
    }
  }
  execution.check();
  return locationsByTriple;
};

const requireTerm = (term, allowedTypes, name) => {
  if (
    !term ||
    !allowedTypes.has(term.termType) ||
    typeof term.value !== "string" ||
    typeof term.equals !== "function"
  ) {
    throw new TypeError(`${name} must be a valid RDF/JS term`);
  }
};

const requireQuadTerms = (subject, predicate, object, graph) => {
  if (subject?.termType === "Quad" || object?.termType === "Quad") {
    throw new UnsupportedConstructError(
      "RDF 1.2 triple terms have no OWL 2 structural mapping",
      { termType: "Quad" },
    );
  }
  requireTerm(subject, SUBJECT_TERM_TYPES, "quad.subject");
  requireTerm(predicate, NAMED_NODE_TERM_TYPES, "quad.predicate");
  requireTerm(object, OBJECT_TERM_TYPES, "quad.object");
  requireTerm(graph, GRAPH_TERM_TYPES, "quad.graph");
  if (object.termType === "Literal") {
    requireTerm(object.datatype, NAMED_NODE_TERM_TYPES, "literal.datatype");
    if (typeof object.language !== "string") {
      throw new TypeError("literal.language must be a string");
    }
  }
};
const requireQuad = (quad) => {
  if (!quad || quad.termType !== "Quad" || typeof quad.equals !== "function") {
    throw new TypeError("dataset values must be RDF/JS quads");
  }
  requireQuadTerms(quad.subject, quad.predicate, quad.object, quad.graph);
};

const requireNamedNode = (term, message, details = {}) => {
  if (term?.termType !== "NamedNode") {
    throw new OWLSyntaxError(message, details);
  }
  return term;
};

const freezeDiagnostic = (diagnostic) => Object.freeze({ ...diagnostic });

function statementDetails(
  selectedGraph,
  locations,
  currentQuad,
  source = currentQuad,
) {
  const sourceLocation = locations.get(
    tripleKey(source.subject, source.predicate, source.object),
  );
  return {
    graph: selectedGraph.value,
    object: currentQuad.object.value,
    predicate: currentQuad.predicate.value,
    quad: Object.freeze({
      graph: rdfTermDescriptor(selectedGraph),
      object: rdfTermDescriptor(currentQuad.object),
      predicate: rdfTermDescriptor(currentQuad.predicate),
      subject: rdfTermDescriptor(currentQuad.subject),
    }),
    ...(sourceLocation ?? {}),
    subject: currentQuad.subject.value,
  };
}

function literalValue(dataFactory, iriFactory, term) {
  if (term.termType !== "Literal") {
    throw new OWLSyntaxError("An OWL literal requires an RDF literal term");
  }
  return term.language
    ? dataFactory.getOWLLiteral(term.value, term.language)
    : dataFactory.getOWLLiteral(
        term.value,
        iriFactory.create(term.datatype.value),
      );
}

function requireListArity(values, minimum, predicate) {
  requireObservedListArity(values.length, minimum, predicate);
}

function requireObservedListArity(observed, minimum, predicate) {
  if (observed < minimum) {
    throw new OWLSyntaxError(
      `The RDF list for ${predicate} requires at least ${minimum} item(s)`,
      { observed, predicate },
    );
  }
}

async function countDistinctUpTo(values, minimum, execution, logicalIdentity) {
  // Stop once the factory's structural minimum is established. Pass the
  // original visited operands and order to the factory itself.
  const distinct = logicalIdentity ? new Set() : new StructuralSet();
  for (const value of values) {
    const turn = execution.cooperate();
    if (turn) await turn;
    if (logicalIdentity) distinct.add(await logicalIdentity(value));
    else distinct.add(value);
    if (distinct.size === minimum) break;
  }
  // Even the last of two inputs can hash an arbitrarily large expression.
  const pending = execution.cooperateBatch();
  if (pending) await pending;
  return distinct.size;
}

async function requireDistinctListArity(
  values,
  minimum,
  predicate,
  execution,
  logicalIdentity,
) {
  requireListArity(values, minimum, predicate);
  const observed = await countDistinctUpTo(
    values,
    minimum,
    execution,
    logicalIdentity,
  );
  requireObservedListArity(observed, minimum, predicate);
}

function checkRdfListLength(configuration, observed) {
  const limit = configuration.maxRdfListLength;
  if (observed > limit)
    throw new ResourceLimitError("The RDF list length limit was exceeded", {
      limit,
      observed: limit + 1,
      resource: "maxRdfListLength",
    });
}

function checkExpressionDepth(configuration, depth) {
  if (depth > configuration.maxExpressionDepth) {
    throw new ResourceLimitError(
      "The OWL expression nesting depth limit was exceeded",
      {
        limit: configuration.maxExpressionDepth,
        observed: depth,
        resource: "maxExpressionDepth",
      },
    );
  }
}

function checkAnnotationDepth(configuration, depth) {
  if (depth > configuration.maxAnnotationDepth) {
    throw new ResourceLimitError(
      "The OWL annotation nesting depth limit was exceeded",
      {
        limit: configuration.maxAnnotationDepth,
        observed: depth,
        resource: "maxAnnotationDepth",
      },
    );
  }
}

class ExecutionController {
  #checkCountdown = 0;
  #clockCountdown = 0;
  #configuration;
  #turn;
  #pausedAt;
  #startedAt;

  constructor(configuration) {
    this.#configuration = configuration;
    this.#startedAt = monotonicNow();
    this.#turn = new CooperativeTurn(this.#startedAt);
  }

  #checkCancellation() {
    const { signal } = this.#configuration;
    if (signal?.aborted) {
      throw abortReason(signal, "The RDF-to-OWL translation was aborted");
    }
  }

  check() {
    this.#checkCancellation();
    // An unbounded Java-provider deadline needs no clock read. Cancellation
    // above and the independent cooperative-yield clock still run normally.
    const { timeoutMs } = this.#configuration;
    if (timeoutMs === Infinity) return;
    const elapsed = (this.#pausedAt ?? monotonicNow()) - this.#startedAt;
    if (elapsed > timeoutMs) {
      throw new ResourceLimitError(
        "The RDF-to-OWL translation timeout was exceeded",
        {
          limit: timeoutMs,
          observed: Math.ceil(elapsed),
          resource: "timeoutMs",
        },
      );
    }
  }

  // Per-item deadline check for loops inside a pass. Cancellation is observed
  // on every call and the timeout clock once per stride. Its countdown is
  // separate from cooperate(), so it never delays a cooperative yield.
  checkEach() {
    if (this.#checkCountdown > 0) {
      this.#checkCountdown -= 1;
      this.#checkCancellation();
      return;
    }
    this.#checkCountdown = COOPERATIVE_CLOCK_STRIDE - 1;
    this.check();
  }

  pause() {
    this.check();
    this.#pausedAt ??= monotonicNow();
  }

  resume() {
    if (this.#pausedAt === undefined) return;
    const now = monotonicNow();
    this.#startedAt += now - this.#pausedAt;
    this.#turn.reset(now);
    this.#pausedAt = undefined;
    this.#clockCountdown = 0;
    this.check();
  }

  cooperate() {
    // Scans call this once per row. Cancellation is observed on every call;
    // the clock is read on the first call and then once per stride, so the
    // reads stay far apart relative to the yield interval and any timeout.
    if (this.#clockCountdown > 0) {
      this.#clockCountdown -= 1;
      this.#checkCancellation();
      return undefined;
    }
    this.#clockCountdown = COOPERATIVE_CLOCK_STRIDE - 1;
    return this.cooperateBatch();
  }

  // Batched callers have already spaced out their checkpoints.
  cooperateBatch() {
    this.check();
    if (!this.#turn.due()) return undefined;
    return this.#turn.wait().then(() => this.check());
  }

  // Use only at a resumable handler boundary. The factory itself remains
  // synchronous, and a thrown callback never enters this continuation.
  afterFactoryCall(value) {
    const turn = this.cooperateBatch();
    return turn ? turn.then(() => value) : value;
  }
}

class OntologyTransaction {
  #annotations = new StructuralSet();
  #axioms;
  #maxAxioms;
  #owned;
  #dataFactory;
  #imports = new StructuralSet();
  #ontologyID;
  #javaAdmission;

  constructor(
    dataFactory,
    configuration,
    owned = false,
    java = false,
    originalFactory,
    execution,
  ) {
    this.#maxAxioms = configuration.maxAxioms;
    this.#owned = owned;
    this.#axioms = owned
      ? new OntologyBuildBuffer(this.#maxAxioms)
      : java
        ? new StructuralAxiomSet()
        : new StructuralSet();
    if (java)
      this.#javaAdmission = new JavaRdfAxiomAdmission(
        this.#axioms,
        this.#maxAxioms,
        hasNativeFactoryOperation(
          originalFactory,
          "getOWLEquivalentClassesAxiom",
        ) &&
          hasNativeFactoryOperation(
            originalFactory,
            "getOWLEquivalentObjectPropertiesAxiom",
          ) &&
          hasNativeFactoryOperation(
            originalFactory,
            "getOWLEquivalentDataPropertiesAxiom",
          ),
        execution,
      );
    this.#dataFactory = dataFactory;
  }

  get javaAxiomAdmission() {
    return this.#javaAdmission;
  }

  addAnnotation(annotation) {
    this.#annotations.add(annotation);
  }

  addAxiom(axiom) {
    if (this.#javaAdmission) {
      return this.#javaAdmission.add(axiom);
    }
    if (!this.#owned) {
      // Foreign factories and DatasetCore inputs retain their original
      // structural observations and are admitted when the ontology is made.
      if (this.#axioms.has(axiom)) return;
      if (this.#axioms.size >= this.#maxAxioms) {
        throw new ResourceLimitError("The ontology axiom limit was exceeded", {
          limit: this.#maxAxioms,
          resource: "maxAxioms",
        });
      }
    }
    this.#axioms.add(axiom);
  }

  addImportsDeclaration(declaration) {
    this.#imports.add(declaration);
  }

  setOntologyID(ontologyID) {
    this.#ontologyID = ontologyID;
  }

  *reverseStructuralValues() {
    yield* [...this.#annotations].reverse();
    yield* this.#owned
      ? this.#axioms.reverseValues()
      : [...this.#axioms].reverse();
  }

  commit(context, transfer = false, publicationClock) {
    const buildBuffer = transfer && this.#owned;
    const ontologyID = this.#ontologyID || this.#dataFactory.getOWLOntologyID();
    const ontology =
      buildBuffer || (transfer && this.#javaAdmission)
        ? {
            getOntologyID: () => ontologyID,
            getAxioms: () => this.#axioms,
            getAnnotations: () => this.#annotations.values(),
            getImportsDeclarations: () => this.#imports.values(),
          }
        : new OWLOntology({
            annotations: this.#annotations,
            axioms: this.#axioms,
            imports: this.#imports,
            ontologyID,
          });
    const frozenContext = Object.freeze({
      ...context,
      diagnostics: Object.freeze(context.diagnostics.map(freezeDiagnostic)),
    });
    return Object.freeze({
      context: frozenContext,
      ontology,
      ...(buildBuffer ? { buildBuffer: this.#axioms } : {}),
      ...(publicationClock
        ? {
            checkPublication: () => publicationClock.check(),
            pauseImports: () => publicationClock.pause(),
            resumeImports: () => publicationClock.resume(),
          }
        : {}),
    });
  }
}

const nativeCreateIri = IRI.create;

/** RDF term IDs and the fallback vocabulary cache have exactly one document's lifetime. */
function parseIriFactory(graph) {
  const iriByTermId = new Array(graph.termCount);
  const vocabulary = new Map();
  return {
    release() {
      iriByTermId.length = 0;
      vocabulary.clear();
    },
    create(value) {
      const create = IRI.create;
      if (create !== nativeCreateIri || typeof value !== "string")
        return create.call(IRI, value);
      const id = graph.namedNodeId(value);
      if (id !== undefined)
        return (iriByTermId[id] ??= create.call(IRI, value));
      // A datatype mentioned only as part of a literal has no SPO dictionary ID.
      let iri = vocabulary.get(value);
      if (!iri) vocabulary.set(value, (iri = create.call(IRI, value)));
      return iri;
    },
  };
}

class RdfGraphInterpreter {
  #iri;
  #metadataPolicy;
  #rdfReconstructionPolicy;
  #supportsScopedSwrl;
  #claimScopedRow;
  #originalFactory;
  #scopedExpressions;
  #retainsSingletonObjectBooleans;
  #sourceStatementCount;
  #unparsedTriples = [];
  #headerState = RDFOntologyHeaderStatus.PARSED_ZERO_HEADERS;
  #knownRoles = new Map();
  #anonymousClassNodes = new Set();
  #anonymousDataRangeNodes = new Set();
  #annotationReifications = new Map();
  #annotationPropertyIris = new Set(BUILT_IN_ANNOTATION_PROPERTIES);
  #implicitAnnotationDomainIris;
  #axiomReifications = new Map();
  #axiomReificationPredicates;
  #detachedSubclassRestrictions = new Map();
  #reifiedSelfSubclasses;
  #repeatedClassExpressionReifications = new Map();
  #propertyChainReifications = new Map();
  #retainedAxiomAnnotationBases = new Set();
  #retainedAnnotationBases = new Set();
  #reificationNodes = new Set();
  #javaAnnotationSources;
  #javaAxiomHeader;
  #javaAnnotationChildren;
  #classExpressionCache = new Map();
  #classExpressionStack = new Set();
  #classIris = new Set([OWL_VOCABULARY.Nothing, OWL_VOCABULARY.Thing]);
  #configuration;
  #consumed = new Set();
  #consumedRows;
  #consumptionKeys = new WeakMap();
  #dataPropertyIris = new Set(BUILT_IN_DATA_PROPERTIES);
  #dataRangeCache = new Map();
  #dataRangeStack = new Set();
  #dataFactory;
  #dataset;
  #read;
  #datatypeIris = new Set([
    RDF_VOCABULARY.langString,
    RDF_VOCABULARY.xmlLiteral,
    RDFS_VOCABULARY.Literal,
  ]);
  #diagnostics;
  #documentScope;
  #propertyEvidence;
  #propertyComponents;
  #recoveredAnnotationPropertyIris = new Set();
  #execution;
  #individualIris = new Set();
  #javaAssertionObjectPropertyIris;
  #javaAssertionDataPropertyIris;
  #javaRangeEvidence;
  #javaResourceOrder;
  #javaInverseUses;
  #javaPreload;
  #javaClassInverses;
  #javaListInverses;
  #javaGenericDataProperties;
  #javaLiteralRdfTypeHasDataRole = false;
  #javaRdfTypeHasAnnotationRole = false;
  #javaRdfTypeLogicalRange;
  #javaTypeLinkRoles;
  #javaTypeDataRanges;
  #javaImportedSignature;
  #javaHeaderTypeReifiers;
  #rdfAxiomNodeStatus = new Map();
  #javaPunnedPropertyRoles;
  #defersJavaRdfOntologyId = false;
  #javaRdfOntologyIdCandidates;
  #listOwners = new Map();
  #javaDataBooleanFactory;
  #javaRecoveredClasses;
  #objectPropertyExpressionCache = new Map();
  #objectPropertyExpressionStack = new Set();
  #objectPropertyIris = new Set(BUILT_IN_OBJECT_PROPERTIES);
  #owl1DataRangeNodes = new Set();
  #ontologyHeaderReferencePropertyIris = new Set([
    OWL_VOCABULARY.backwardCompatibleWith,
    OWL_VOCABULARY.incompatibleWith,
    OWL_VOCABULARY.priorVersion,
  ]);
  #ontologyID;
  #selectedGraph;
  #ontologyHeaderIRI;
  #retrievalIRI;
  #sourceLocationsByTriple;
  #rdfsRoles = new Map();
  #rdfsClassTerms = new Map();
  #rdfsPropertyIris = new Set();
  #discoveredRoleUses = new Map();
  #selection;
  #discoveredDefaultRoles = new Map();
  #roleProofs;
  #retryEvidence;
  #roleRules;
  #namedRoles;
  #roleProofScope;
  #retainedStatements = [];
  #swrlRuleSides = new Set();
  #transaction;

  constructor({
    configuration,
    dataFactory,
    dataset,
    iriFactory,
    read,
    declarationEntities = [],
    sourceRoles = [],
    reconsiderImports,
    javaImportedSignature,
    diagnostics,
    documentIRI,
    retrievalIRI,
    documentScope,
    execution,
    ontologyID,
    propertyEvidence,
    roleProofScope,
    selectedGraph,
    sourceLocationsByTriple,
    sourceStatementCount,
    claimScopedRow,
    guardedFactory,
    transaction,
  }) {
    this.#configuration = configuration;
    this.#javaImportedSignature = javaImportedSignature;
    const behaviorDefinition = new OntologyBehaviorContext(
      OWLOntologyLoaderConfiguration.prototype.getBehaviorProfileId.call(
        configuration,
      ),
    ).behaviorProfileDefinition;
    this.#metadataPolicy = behaviorDefinition.rdfParserMetadataPolicy;
    this.#rdfReconstructionPolicy = behaviorDefinition.rdfReconstructionPolicy;
    this.#supportsScopedSwrl =
      configuration.parsingMode === "compatible" &&
      behaviorDefinition.owlSyntaxPolicy.supportsScopedSwrl;
    this.#retainsSingletonObjectBooleans =
      configuration.parsingMode === "compatible" &&
      behaviorDefinition.objectBooleanExpressionPolicy
        .minimumDistinctOperands === 1;
    this.#sourceStatementCount = sourceStatementCount;
    this.#originalFactory = dataFactory;
    this.#dataFactory = guardedFactory ?? dataFactory;
    this.#dataset = dataset;
    this.#iri = iriFactory;
    this.#claimScopedRow = claimScopedRow;
    if (!claimScopedRow) this.#consumedRows = read.createRowMarks?.();
    this.#read = read;
    this.#propertyEvidence = propertyEvidence;
    this.#diagnostics = diagnostics;
    this.#ontologyHeaderIRI = documentIRI?.value;
    this.#retrievalIRI = retrievalIRI?.value;
    this.#documentScope = documentScope;
    this.#execution = execution;
    this.#selectedGraph = selectedGraph;
    this.#sourceLocationsByTriple = sourceLocationsByTriple;
    this.#transaction = transaction;
    this.#ontologyID = ontologyID;
    this.#roleProofScope = roleProofScope;
    // The Java traversal owns the scoped reader's live evidence. Its
    // constructor operations do not seed or run graph role inference.
    if (claimScopedRow) return;
    const check = () => this.#execution.checkEach();
    this.#roleRules = new RoleRuleWorklist(check);
    this.#roleProofs = new RoleProofIndex(
      roleProofScope,
      check,
      (key, live) => {
        // Other modes already resolved property-category precedence before
        // recording the original declarations. Do not revive a discarded role.
        if (this.#configuration.parsingMode !== "preserve") return;
        this.#roleRules.changed(this.#roleProofs.fact(key));
        const separator = key.indexOf("\u0000");
        const type = key.slice(0, separator),
          term = key.slice(separator + 1);
        const [termType, value] = JSON.parse(term);
        const named = termType === "NamedNode";
        const values = named
          ? this.#namedRoleSets().get(type)
          : type === OWL_VOCABULARY.Class
            ? this.#anonymousClassNodes
            : type === RDFS_VOCABULARY.Datatype
              ? this.#anonymousDataRangeNodes
              : undefined;
        if (live) values?.add(named ? value : term);
        else values?.delete(named ? value : term);
      },
    );
    for (const [type, values] of this.#namedRoleSets())
      for (const value of values)
        this.#roleProofs.anchor(
          this.#fact({ termType: "NamedNode", value }, type),
        );
    for (const entity of declarationEntities) {
      this.#recordDeclarationEntity(entity);
    }
    // Built-ins and explicit declarations supplied by the managed closure are
    // known inputs. Inferred role propagation is not an authored declaration.
    for (const [type, values] of this.#namedRoleSets())
      this.#knownRoles.set(type, new Set(values));
    for (const iri of OWL_BUILT_IN_DATATYPES)
      this.#knownRoles.get(RDFS_VOCABULARY.Datatype).add(iri);
    let localEvidence;
    const competing = reconsiderImports
      ? {
          changed: new Map(),
          premises: new Map(),
          prior: reconsiderImports.prior,
        }
      : undefined;
    for (const role of sourceRoles) {
      if (role.iri === undefined) continue; // Anonymous identity is document local.
      if (role.evidence?.scope === roleProofScope) {
        localEvidence = role.evidence;
        continue;
      }
      if (this.#configuration.parsingMode !== "preserve")
        this.#namedRoleSets().get(role.type)?.add(role.iri);
      const key =
        role.type +
        "\u0000" +
        termKey({ termType: "NamedNode", value: role.iri });
      let source;
      if (role.evidence)
        source = this.#roleProofs.importFact(role.evidence, key);
      else this.#roleProofs.anchor(this.#roleProofs.fact(key));
      if (
        competing &&
        role.evidence &&
        (role.type === OWL_VOCABULARY.Class ||
          role.type === RDFS_VOCABULARY.Datatype)
      ) {
        const output = this.#fact(
          { termType: "NamedNode", value: role.iri },
          role.type === OWL_VOCABULARY.Class
            ? RDFS_VOCABULARY.Datatype
            : OWL_VOCABULARY.Class,
        );
        competing.premises.set(output, this.#roleProofs.fact(key));
        if (reconsiderImports.changed.has(roleEvidenceKey(role))) {
          if (!competing.changed.has(output))
            competing.changed.set(output, new Set());
          competing.changed.get(output).add(source);
        }
      }
      if (role.type === RDFS_VOCABULARY.Class)
        this.#rdfsClassTerms.set(
          termKey({ termType: "NamedNode", value: role.iri }),
          { termType: "NamedNode", value: role.iri },
        );
      if (role.type === RDF_VOCABULARY.Property)
        this.#rdfsPropertyIris.add(role.iri);
    }
    // Install current imports before replaying local dependencies so each
    // forward edge can reuse its independently grounded input immediately.
    if (localEvidence) {
      // Imported proofs can depend on independently inferred local property
      // roles. Give those inputs time to settle before replaying competitors.
      if (competing?.changed.size)
        this.#retryEvidence = { localEvidence, competing };
      else this.#roleProofs.importFact(localEvidence);
    }
  }

  #recordDeclarationEntity(entity) {
    const type = RDF_ROLE_BY_ENTITY_KIND.get(entity.kind);
    this.#namedRoleSets().get(type)?.add(entity.iri.value);
    if (type)
      this.#roleProofs.anchor(
        this.#fact({ termType: "NamedNode", value: entity.iri.value }, type),
      );
  }

  #namedRoleSets() {
    return (this.#namedRoles ??= new Map([
      [OWL_VOCABULARY.Class, this.#classIris],
      [RDFS_VOCABULARY.Datatype, this.#datatypeIris],
      [OWL_VOCABULARY.ObjectProperty, this.#objectPropertyIris],
      [OWL_VOCABULARY.DatatypeProperty, this.#dataPropertyIris],
      [OWL_VOCABULARY.AnnotationProperty, this.#annotationPropertyIris],
      [OWL_VOCABULARY.NamedIndividual, this.#individualIris],
    ]));
  }

  async #guessedDeclarations() {
    const guessedDeclarations = [];
    const guessedIrisByKind = new Map();
    const visited = new Set();
    const cachedVisits = new WeakMap();
    for (const cache of [
      this.#classExpressionCache,
      this.#dataRangeCache,
      this.#objectPropertyExpressionCache,
      this.#swrlRuleSides,
    ])
      for (const expression of cache.values()) {
        cachedVisits.set(expression, false);
        const yielded = this.#execution.cooperate();
        if (yielded) await yielded;
      }
    const pending = [];
    // Visit each immutable root in the previous order. Identity tracking is
    // local to one axiom or annotation. A cached anonymous expression can be
    // shared by many axioms, so remember those subtrees across roots.
    for (const root of this.#transaction.reverseStructuralValues()) {
      pending.push(root);
      visited.clear();
      while (pending.length) {
        const value = pending.pop();
        const cached = cachedVisits.get(value);
        if (
          value &&
          typeof value === "object" &&
          cached !== true &&
          !visited.has(value)
        ) {
          if (cached === false) cachedVisits.set(value, true);
          else visited.add(value);
          const type = RDF_ROLE_BY_ENTITY_KIND.get(value.kind);
          if (type && !this.#knownRoles.get(type)?.has(value.iri.value)) {
            let guessedIris = guessedIrisByKind.get(value.kind);
            if (!guessedIris) {
              guessedIris = new Set();
              guessedIrisByKind.set(value.kind, guessedIris);
            }
            if (!guessedIris.has(value.iri.value)) {
              guessedIris.add(value.iri.value);
              guessedDeclarations.push({
                iri: value.iri,
                entityType: value.kind,
              });
            }
          }
          for (const child of Object.values(value))
            if (child && typeof child === "object") pending.push(child);
        }
        const yielded = this.#execution.cooperate();
        if (yielded) await yielded;
      }
    }
    return guessedDeclarations;
  }

  async parserMetaData() {
    return new RDFParserMetaData({
      tripleCount:
        this.#metadataPolicy.tripleCount === "source-statement-occurrences"
          ? (this.#sourceStatementCount ?? this.#dataset.size)
          : this.#dataset.size,
      headerState:
        this.#metadataPolicy.headerStatus === "java-consumer-one-header"
          ? RDFOntologyHeaderStatus.PARSED_ONE_HEADER
          : this.#headerState,
      unparsedTriples: this.#unparsedTriples,
      guessedDeclarations: this.#metadataPolicy.reportsGuessedDeclarations
        ? await this.#guessedDeclarations()
        : [],
    });
  }

  // This is a private parsing signature, not source evidence or a collection
  // of Declaration axioms. Merely mentioning a name must not echo an imported
  // provisional role back through an import cycle.
  discoveredNamedRoles() {
    const roles = [...this.#rdfsRoles.values()];
    let evidence;
    for (const [fact, { conditional, ...role }] of this.#discoveredRoleUses) {
      this.#execution.checkEach();
      if (!conditional) roles.push(role);
      else if (this.#roleProofs.derivedHere(fact)) {
        evidence ??= this.#roleProofs.evidence();
        roles.push({ ...role, evidence });
      }
    }
    return roles;
  }

  discoveredDefaultRoles() {
    return [...this.#discoveredDefaultRoles.values()];
  }

  #fact(term, type) {
    return this.#roleProofs.fact(type + "\u0000" + termKey(term));
  }

  // Every listed premise independently suffices. The negative tests in the
  // rule body still run in authored order, without the rule's own support.
  #premisesFor(term, type, excluded, projection) {
    if (type === RDFS_VOCABULARY.Datatype && isXsdDatatype(term))
      return UNCONDITIONAL_ROLE_SUPPORT;
    const fact = this.#fact(term, type);
    this.#roleRules.read(excluded, fact);
    const supported = projection
      ? projection.has(fact)
      : this.#roleProofs.independent(fact, excluded);
    return supported ? [fact] : [];
  }

  #beginRoleRule(rule, watch = true) {
    if (this.#roleProofs.deferred(rule)) return false;
    if (watch && !this.#roleRules.begin(rule, this.#roleProofs.uses(rule)))
      return false;
    this.#selection = { outputs: new Set(), watch };
    return true;
  }

  // Return only this selection's outputs. A fact still live through an
  // unrelated rule does not confirm the requested transfer.
  #finishRoleRule(rule, wake, owner, batch) {
    const { inputs, outputs, watch } = this.#selection;
    this.#selection = undefined;
    if (batch) {
      // Close the read subscription before evaluating a sibling. Dormant
      // readers must be subscribed when the entire batch becomes visible.
      if (watch)
        this.#roleRules.finish(rule, Boolean(inputs?.size && outputs.size));
      if (inputs?.size && outputs.size) {
        batch.set(rule, { inputs, outputs, owner });
        return outputs;
      }
      if (this.#roleProofs.uses(rule)) batch.set(rule, undefined);
      return;
    }
    const changed = this.#roleProofs.replace(
      rule,
      inputs ?? new Set(),
      outputs,
      owner,
    );
    if (watch) this.#roleRules.finish(rule, this.#roleProofs.uses(rule));
    if (changed && wake)
      for (const fact of outputs) {
        this.#execution.checkEach();
        if (this.#roleProofs.has(fact)) wake(fact);
      }
    if (inputs?.size && outputs.size) return outputs;
  }

  #recordDiscoveredRole(term, type, premises) {
    const fact = this.#fact(term, type);
    const changed = !this.#roleProofs.has(fact);
    if (this.#selection) {
      // A component or list applies one selection to all of its members.
      // Keep that fan-in once, rather than copying it to every conclusion.
      if (!this.#selection.inputs) {
        this.#selection.inputs = new Set();
        for (const premise of premises) {
          this.#execution.checkEach();
          this.#selection.inputs.add(premise);
        }
      }
      this.#selection.outputs.add(fact);
    } else this.#roleProofs.anchor(fact);
    if (
      term.termType === "NamedNode" &&
      (!this.#selection || !this.#discoveredRoleUses.has(fact))
    ) {
      this.#discoveredRoleUses.set(fact, {
        iri: term.value,
        type,
        origin: "use",
        conditional: Boolean(this.#selection),
      });
    }
    return changed;
  }

  async discoverSourceRoles(stage) {
    this.#discoverRdfsRoles();
    await this.#readDeclarations(false);
    await this.#discoverOwlUseRoles(stage !== "explicit");
    if (["rdfs", "complete"].includes(stage)) await this.#propagateRdfsRoles();
    if (stage === "complete") {
      // Generic roles have reached closure before applying the ordinary OWL
      // reading of otherwise untyped subclass endpoints and class assertions.
      for (const quad of this.#read.quads) {
        if (
          quad.predicate.value === RDFS_VOCABULARY.subClassOf &&
          ![quad.subject, quad.object].some((term) =>
            this.#isRdfsClassOnly(term),
          )
        ) {
          for (const term of [quad.subject, quad.object])
            if (term.termType === "NamedNode" && !this.#isDataRangeTerm(term)) {
              this.#classIris.add(term.value);
              this.#recordDiscoveredRole(term, OWL_VOCABULARY.Class);
              this.#discoveredDefaultRoles.set(term.value, {
                iri: term.value,
                type: OWL_VOCABULARY.Class,
                origin: "use",
              });
            }
        }
        if (
          quad.predicate.value === RDF_VOCABULARY.type &&
          quad.object.termType === "NamedNode" &&
          !NON_ASSERTION_TYPES.has(quad.object.value) &&
          ![
            OWL_VOCABULARY.DeprecatedClass,
            OWL_VOCABULARY.DeprecatedProperty,
          ].includes(quad.object.value) &&
          !this.#isRdfsClassOnly(quad.object) &&
          !this.#isDataRangeTerm(quad.object)
        ) {
          this.#classIris.add(quad.object.value);
          this.#recordDiscoveredRole(quad.object, OWL_VOCABULARY.Class);
          this.#discoveredDefaultRoles.set(quad.object.value, {
            iri: quad.object.value,
            type: OWL_VOCABULARY.Class,
            origin: "use",
          });
        }
        {
          const yielded = this.#execution.cooperate();
          if (yielded) await yielded;
        }
      }
      await this.#discoverOwlUseRoles();
    }
  }

  // Discover roles forced by OWL syntax without reconstructing, consuming or
  // repairing a triple. Ambiguous FunctionalProperty/hasKey/restriction uses
  // stay unresolved for the final parser to reject. Lists are read without
  // touching the reconstruction ownership/accounting tables.
  async #discoverOwlUseRoles(resolveConditional = true) {
    const C = OWL_VOCABULARY.Class,
      D = RDFS_VOCABULARY.Datatype,
      OP = OWL_VOCABULARY.ObjectProperty,
      DP = OWL_VOCABULARY.DatatypeProperty,
      NI = OWL_VOCABULARY.NamedIndividual;
    const roleSets = this.#namedRoleSets();
    const mark = (term, type, supports = UNCONDITIONAL_ROLE_SUPPORT) => {
      const values =
        term.termType === "NamedNode"
          ? roleSets.get(type)
          : term.termType === "BlankNode"
            ? type === C
              ? this.#anonymousClassNodes
              : type === D
                ? this.#anonymousDataRangeNodes
                : undefined
            : undefined;
      if (!values) return;
      if (!supports.length) return;
      this.#recordDiscoveredRole(term, type, supports);
      // Conditional conclusions enter the category sets through the proof
      // index's activation callback. A pending group cannot seed a peer.
      if (this.#selection) return;
      const key = term.termType === "NamedNode" ? term.value : termKey(term);
      if (!values.has(key)) {
        values.add(key);
      }
    };
    const list = createPreserveRoleListReader(
      (term, predicate) => this.#outgoing(term, predicate),
      termKey,
      (length) => this.#checkRdfListLength(length),
      () => this.#execution.cooperate(),
    );
    const markList = async (head, type, supports) => {
      for (const member of await list(head)) {
        const yielded = this.#execution.cooperate();
        if (yielded) await yielded;
        mark(member, type, supports);
      }
    };
    const selectBoolean = async (rule, { subject, object }) => {
      if (!this.#beginRoleRule(rule)) return;
      const data = this.#premisesFor(subject, D, rule);
      const classes = this.#premisesFor(subject, C, rule);
      if (Boolean(data.length) !== Boolean(classes.length))
        await markList(
          object,
          data.length ? D : C,
          data.length ? data : classes,
        );
      this.#finishRoleRule(rule);
    };
    // Revisit only predicates whose use can vary with grounding. The read
    // index retains positions, so no compact StatementRow escapes its pass.
    const predicates = [
      RDF_VOCABULARY.type,
      OWL_VOCABULARY.intersectionOf,
      OWL_VOCABULARY.unionOf,
      OWL_VOCABULARY.equivalentClass,
    ];
    if (resolveConditional)
      predicates.push(
        OWL_VOCABULARY.onProperty,
        RDFS_VOCABULARY.domain,
        RDFS_VOCABULARY.range,
      );
    // A withdrawn output stays ineligible only while its opposing
    // evidence survives. No selection state crosses a discovery or import view.
    let withdrawnOutputs;
    let reset = true;
    for (let first = true; ; first = false) {
      if (reset) withdrawnOutputs = undefined;
      this.#roleProofs.beginPass(reset);
      this.#roleRules.beginPass();
      reset = false;
      const restrictionGroups = new Map();
      const singles = [],
        groups = [];
      const links = [];
      let hasBoolean = false;

      if (resolveConditional) await this.#inferImplicitPropertyCategories();
      if (this.#retryEvidence) {
        const { localEvidence, competing } = this.#retryEvidence;
        this.#roleProofs.importFact(localEvidence, undefined, competing);
        this.#retryEvidence = undefined;
      }
      const rows = first
        ? this.#read.quads
        : this.#read.indexedQuads({
            predicates,
            interval: CHECK_INTERVAL,
            checkBefore: true,
          });
      for (const sourceQuad of rows) {
        if (!sourceQuad) {
          const yielded = this.#execution.cooperateBatch();
          if (yielded) await yielded;
          continue;
        }
        const yielded = this.#execution.cooperate();
        if (yielded) await yielded;
        const { subject, predicate, object } = sourceQuad;
        const p = predicate.value;
        if (object.termType === "Literal") mark(object.datatype, D);
        if (p === RDF_VOCABULARY.type) {
          if (object.termType === "NamedNode") {
            if (OBJECT_ONLY_CHARACTERISTICS.has(object.value))
              mark(subject, OP);
            if (object.value === OWL_VOCABULARY.Restriction) mark(subject, C);
            if (object.value === OWL_VOCABULARY.Class) mark(subject, C);
            if (
              [RDFS_VOCABULARY.Datatype, OWL_VOCABULARY.DataRange].includes(
                object.value,
              )
            )
              mark(subject, D);
          }
          if (this.#isKnownClassExpressionTerm(object)) mark(subject, NI);
        } else if (p === OWL_VOCABULARY.inverseOf) {
          mark(subject, OP);
          mark(object, OP);
        } else if (p === OWL_VOCABULARY.propertyChainAxiom) {
          mark(subject, OP);
          await markList(object, OP);
        } else if (
          [OWL_VOCABULARY.disjointWith, OWL_VOCABULARY.complementOf].includes(p)
        ) {
          mark(subject, C);
          mark(object, C);
        } else if (
          [
            OWL_VOCABULARY.datatypeComplementOf,
            OWL_VOCABULARY.onDatatype,
          ].includes(p)
        ) {
          mark(subject, D);
          mark(object, D);
        } else if (p === OWL_VOCABULARY.disjointUnionOf) {
          mark(subject, C);
          await markList(object, C);
        } else if (
          [OWL_VOCABULARY.onClass, OWL_VOCABULARY.onDataRange].includes(p)
        ) {
          const data = p === OWL_VOCABULARY.onDataRange;
          mark(subject, C);
          mark(object, data ? D : C);
          for (const { object: property } of this.#outgoing(
            subject,
            OWL_VOCABULARY.onProperty,
          ))
            mark(property, data ? DP : OP);
        } else if (p === OWL_VOCABULARY.onProperties) {
          mark(subject, C);
          await markList(object, DP);
          for (const filler of [
            OWL_VOCABULARY.someValuesFrom,
            OWL_VOCABULARY.allValuesFrom,
          ])
            for (const { object: term } of this.#outgoing(subject, filler))
              mark(term, D);
        } else if (p === OWL_VOCABULARY.onProperty) {
          mark(subject, C);
          // Index each subject's fillers once per pass.
          const key = this.#termIndexKey(subject);
          let group = restrictionGroups.get(key);
          if (!group) {
            group = {
              roles: new Set(),
              fillers: [],
              properties: [],
            };
            restrictionGroups.set(key, group);
            for (const quad of this.#outgoing(subject)) {
              this.#execution.checkEach();
              const predicate = quad.predicate.value;
              if (predicate === OWL_VOCABULARY.onProperty)
                group.properties.push(quad.object);
              if (predicate === OWL_VOCABULARY.hasValue)
                group.roles.add(quad.object.termType === "Literal" ? DP : OP);
              if (predicate === OWL_VOCABULARY.hasSelf) group.roles.add(OP);
              if (
                resolveConditional &&
                (predicate === OWL_VOCABULARY.someValuesFrom ||
                  predicate === OWL_VOCABULARY.allValuesFrom)
              ) {
                group.fillers.push(quad);
              }
            }
            if (group.fillers.length) {
              const single =
                group.fillers.length === 1 && group.properties.length === 1;
              if (!single) group.owner = termKey(subject);
              (single ? singles : groups).push(group);
            }
          }
          for (const role of group.roles) mark(object, role);
        } else if (
          [OWL_VOCABULARY.intersectionOf, OWL_VOCABULARY.unionOf].includes(p)
        ) {
          hasBoolean = true;
          await selectBoolean(this.#booleanRule(sourceQuad), sourceQuad);
        } else if (
          p === OWL_VOCABULARY.equivalentClass ||
          (resolveConditional &&
            [RDFS_VOCABULARY.domain, RDFS_VOCABULARY.range].includes(p))
        ) {
          if (resolveConditional) links.push(sourceQuad);
          this.#selectRoleLink(sourceQuad, mark);
        }
      }
      // Collect all direct uses before adopting conditional evidence. A
      // singleton binds one specific property; a grouped use cannot override
      // this independent selection merely by occurring earlier in the graph.
      const region =
        groups.length ||
        (singles.length && (hasBoolean || this.#propertyComponents?.size))
          ? await this.#replayRegion(groups, singles, links, list, hasBoolean)
          : undefined;

      if (region?.links.length) this.#refreshRoleLinks(region.links, mark);
      if (region?.related.length) {
        withdrawnOutputs = this.#withdrawCircularUses(
          region.related,
          withdrawnOutputs,
        );
        this.#roleProofs.certifyInputs(
          region.related.map((use) => {
            this.#execution.checkEach();
            return this.#restrictionRule(use.properties[0], use.fillers[0]);
          }),
        );
      }
      const decision = await this.#settleSingletons(
        singles,
        groups,
        links,
        mark,
        region?.operands,
      );
      if (region) {
        // A specific use can ground a dormant Boolean expression during
        // settlement. Give its operands that proof before a component
        // transfer can supply a weaker alternative.
        for (const rule of this.#roleRules.awakened(region.booleans)) {
          const yielded = this.#execution.cooperate();
          if (yielded) await yielded;
          await selectBoolean(rule, region.booleans.get(rule));
        }
        await this.#propagateGroups(groups, singles, region, decision, mark);
      }
      const changed = this.#roleProofs.changedAfterPass();
      if (changed && !this.#roleProofs.repeatsSelection(this.#roleRules))
        continue;

      if (this.#roleProofs.releaseDeferred()) {
        reset = true;
        continue;
      }
      if (!changed && !decision.selection?.incompatible) break;
      throw new OWLSyntaxError(
        "The RDF property roles require incompatible conditional selections",
        { reason: "RDF_INCOMPATIBLE_PROPERTY_ROLES" },
      );
    }
  }

  // A transfer can lose its premise later in the same scan. Recheck
  // property constraints first, then each affected chain in dependency
  // order. The outer fixed point revisits any remaining cyclic dependencies.
  #refreshRoleLinks(links, mark) {
    const incoming = new Map(),
      outgoing = new Map();
    for (const link of links) {
      this.#execution.checkEach();
      if (link.predicate.value !== OWL_VOCABULARY.equivalentClass) {
        this.#selectRoleLink(link, mark);
        continue;
      }
      const subject = this.#termIndexKey(link.subject);
      const object = this.#termIndexKey(link.object);
      if (!outgoing.has(subject)) outgoing.set(subject, []);
      outgoing.get(subject).push(link);
      incoming.set(object, (incoming.get(object) ?? 0) + 1);
    }
    const ready = new Set();
    for (const subject of outgoing.keys()) {
      this.#execution.checkEach();
      if (!incoming.has(subject)) ready.add(subject);
    }
    for (const subject of ready) {
      this.#execution.checkEach();
      for (const link of outgoing.get(subject)) {
        this.#execution.checkEach();
        this.#selectRoleLink(link, mark);
        const object = this.#termIndexKey(link.object);
        const left = incoming.get(object) - 1;
        incoming.set(object, left);
        if (!left && outgoing.has(object)) ready.add(object);
      }
      outgoing.delete(subject);
    }
    for (const uses of outgoing.values())
      for (const link of uses) {
        this.#execution.checkEach();
        this.#selectRoleLink(link, mark);
      }
  }

  #booleanRule(quad) {
    return `${this.#roleProofScope}|boolean|${quadKey(quad)}`;
  }

  #roleLinkRule(quad) {
    const { subject, predicate, object } = quad;
    if (predicate.value === OWL_VOCABULARY.equivalentClass)
      return this.#roleProofScope + "|equivalent|" + quadKey(quad);
    return `${this.#roleProofScope}|${predicate.value}|${termKey(subject)}|${termKey(object)}`;
  }

  #selectRoleLink(sourceQuad, mark, wake, batch) {
    const {
      subject,
      object,
      predicate: { value: p },
    } = sourceQuad;
    const C = OWL_VOCABULARY.Class,
      D = RDFS_VOCABULARY.Datatype,
      DP = OWL_VOCABULARY.DatatypeProperty,
      OP = OWL_VOCABULARY.ObjectProperty;
    const rule = this.#roleLinkRule(sourceQuad);
    if (!this.#beginRoleRule(rule)) return;
    if (p === OWL_VOCABULARY.equivalentClass) {
      const dataPremises = this.#premisesFor(subject, D, rule),
        objectPremises = this.#premisesFor(subject, C, rule);
      const data = dataPremises.length > 0,
        objectRole = objectPremises.length > 0;
      if (data !== objectRole)
        mark(object, data ? D : C, data ? dataPremises : objectPremises);
    } else {
      const roles = [OWL_VOCABULARY.AnnotationProperty, DP, OP]
        .map((type) => ({
          type,
          premises:
            type === OP && subject.termType === "BlankNode"
              ? UNCONDITIONAL_ROLE_SUPPORT
              : this.#premisesFor(subject, type, rule),
        }))
        .filter(({ premises }) => premises.length);
      if (
        roles.length === 1 &&
        roles[0].type !== OWL_VOCABULARY.AnnotationProperty
      )
        mark(
          object,
          p === RDFS_VOCABULARY.domain || roles[0].type === OP ? C : D,
          roles[0].premises,
        );
    }
    return this.#finishRoleRule(rule, wake, undefined, batch);
  }

  #selectRestriction(
    object,
    quad,
    mark,
    { wake, batch, disqualified, projection, admission },
  ) {
    const C = OWL_VOCABULARY.Class,
      D = RDFS_VOCABULARY.Datatype,
      DP = OWL_VOCABULARY.DatatypeProperty,
      OP = OWL_VOCABULARY.ObjectProperty;
    const rule = this.#restrictionRule(object, quad);
    // The subject index owns wakeups, so no dormant pair is retained.
    if (!this.#beginRoleRule(rule, false)) return;
    const propertyPremises = [DP, OP].map((type) =>
      type === OP && object.termType === "BlankNode"
        ? UNCONDITIONAL_ROLE_SUPPORT
        : this.#premisesFor(object, type, rule, projection),
    );
    // A logical domain can entail a class along directed links without
    // providing a premise for its owner's reverse restriction. Use the
    // independent projection for that direction only.
    const source = admission?.premises(quad) ?? projection;
    const fillerPremises = [D, C].map((type) =>
      this.#premisesFor(quad.object, type, rule, source),
    );
    const propertyKnown = propertyPremises.some((premises) => premises.length);
    const fillerKnown = fillerPremises.some((premises) => premises.length);
    const candidates = [0, 1].filter(
      (index) =>
        (!propertyKnown || propertyPremises[index].length) &&
        (!fillerKnown || fillerPremises[index].length),
    );
    if (candidates.length === 1) {
      const index = candidates[0],
        other = 1 - index;
      const role = index === 0 ? DP : OP;
      const forward =
        !propertyPremises[other].length && propertyPremises[index].length;
      const reverse =
        !fillerPremises[other].length && fillerPremises[index].length;
      const fromProperty =
        forward && (!admission || admission.forward(quad.object, role, object));
      const fromFiller =
        reverse && (!admission || admission.reverse(object, quad.object, role));
      if (fromProperty || fromFiller) {
        const supports = [
          ...(fromProperty ? propertyPremises[index] : []),
          ...(fromFiller ? fillerPremises[index] : []),
        ];
        if (
          propertyPremises[other].length ||
          fillerPremises[other].length ||
          (forward && !fromProperty) ||
          (reverse && !fromFiller)
        )
          disqualified?.add(rule);
        mark(object, role, supports);
        mark(quad.object, index === 0 ? D : C, supports);
      }
    }
    return this.#finishRoleRule(rule, wake, undefined, batch);
  }

  // Compute the dependency boundary before either withdrawing selections
  // or replaying them. A group can reach other restrictions through a
  // property component, a shared filler or either end of a class link.
  async #replayRegion(groups, singles, links, list, hasBoolean) {
    const properties = new Map(),
      fillers = new Map();
    const slot = (term, property) => {
      const index = property ? properties : fillers;
      const key = property
        ? this.#propertyComponent(term)
        : this.#termIndexKey(term);
      if (!index.has(key))
        index.set(key, {
          members: [],
          component: property && Array.isArray(key) && key.length > 1,
        });
      return index.get(key);
    };
    for (const group of groups) {
      for (const p of group.properties) {
        this.#execution.checkEach();
        slot(p, true).grouped = true;
      }
      for (const { object } of group.fillers) {
        this.#execution.checkEach();
        slot(object, false).grouped = true;
      }
    }
    const expressions = new Map();
    const attach = (a, b) => {
      a.members.push(b);
      b.members.push(a);
    };
    for (const use of singles) {
      this.#execution.checkEach();
      const filler = slot(use.fillers[0].object, false);
      filler.consumer = true;
      // Subproperties and equivalent properties can bring different
      // fillers to the same decision. Their declarations remain separate.
      const property = slot(use.properties[0], true);
      const first = property.firstFiller;
      if (!first) property.firstFiller = filler;
      else if (first !== filler) first.competing = filler.competing = true;
      // A specific use can also supply Boolean operands outside this
      // property component, even when no domain mentions the expression.
      if (hasBoolean) expressions.set(filler, use.fillers[0].object);
      attach(property, filler);
    }
    for (const { subject, predicate, object } of links) {
      this.#execution.checkEach();
      const source = slot(
        subject,
        predicate.value !== OWL_VOCABULARY.equivalentClass,
      );
      const target = slot(object, false);
      if (predicate.value === OWL_VOCABULARY.equivalentClass)
        source.consumer = true;
      // Only a property component with specific uses needs to distinguish
      // terminal Boolean expressions from those with downstream uses.
      if (hasBoolean && singles.length && !target.linked)
        expressions.set(target, object);
      target.linked = true;
      attach(source, target);
    }
    // Boolean evidence flows to each operand. A consumer of one member
    // does not connect its other uses to all the siblings in the list.
    // Index each list cell once, even when several heads share its suffix.
    const parents = new Map(),
      children = new Map(),
      cells = new Set(),
      competing = new Map();
    const depend = (source, target) => {
      if (!parents.has(target)) parents.set(target, []);
      parents.get(target).push(source);
      if (!children.has(source)) children.set(source, []);
      children.get(source).push(target);
    };
    for (const [expression, term] of expressions) {
      this.#execution.checkEach();
      for (const type of [
        OWL_VOCABULARY.intersectionOf,
        OWL_VOCABULARY.unionOf,
      ]) {
        for (const row of this.#outgoing(term, type)) {
          (expression.rules ??= []).push(row);
          let prior = expression;
          for (const cell of await list(row.object, { cells: true })) {
            const yielded = this.#execution.cooperate();
            if (yielded) await yielded;
            depend(prior, cell);
            if (cells.has(cell)) break;
            cells.add(cell);
            const member = slot(cell.value, false);
            if (!expressions.has(member)) expressions.set(member, cell.value);
            if (member.competing) competing.set(member, cell.value);
            depend(cell, member);
            prior = cell;
          }
        }
      }
    }
    const needed = new Set();
    for (const node of expressions.keys()) {
      this.#execution.checkEach();
      // Grouped consumers run in their own wave. Only a specific or
      // linked consumer can make a separate Boolean supplier conditional.
      if (node.consumer) needed.add(node);
    }
    for (const node of needed) {
      this.#execution.checkEach();
      if (expressions.has(node)) node.consumer = true;
      for (const parent of parents.get(node) ?? []) {
        this.#execution.checkEach();
        needed.add(parent);
      }
    }
    for (const index of [properties, fillers])
      for (const start of index.values()) {
        this.#execution.checkEach();
        if (start.region) continue;
        const region = { grouped: false, linked: false, component: false };
        const pending = new Set([start]);
        for (const node of pending) {
          this.#execution.checkEach();
          node.region = region;
          if (node.grouped) region.grouped = true;
          if (node.linked && node.consumer) region.linked = true;
          if (node.component) region.component = true;
          for (const peer of node.members) {
            this.#execution.checkEach();
            pending.add(peer);
          }
        }
      }
    // A component may feed the expression or consume its operand.
    // Follow the list direction from actual expressions without joining
    // siblings or depending on the presence of unrelated property links.
    const supplied = new Set();
    if (competing.size) {
      for (const expression of expressions.keys()) {
        this.#execution.checkEach();
        if (expression.rules) supplied.add(expression);
      }
      for (const source of supplied) {
        this.#execution.checkEach();
        for (const child of children.get(source) ?? []) {
          this.#execution.checkEach();
          supplied.add(child);
        }
      }
    }
    const booleans = new Map(),
      operands = new Set(),
      suppliers = new Set();
    for (const [member, term] of competing) {
      this.#execution.checkEach();
      if (!supplied.has(member)) continue;
      suppliers.add(member);
      operands.add(this.#fact(term, OWL_VOCABULARY.Class));
      operands.add(this.#fact(term, RDFS_VOCABULARY.Datatype));
    }
    for (const node of suppliers) {
      this.#execution.checkEach();
      if (node.region) node.region.affected = true;
      for (const row of node.rules ?? []) {
        this.#execution.checkEach();
        booleans.set(this.#booleanRule(row), row);
      }
      for (const parent of parents.get(node) ?? []) {
        this.#execution.checkEach();
        suppliers.add(parent);
      }
    }
    // Keep positive chains on the incremental worklist. Only a
    // conditional region needs an affected Boolean dependency or
    // grouped work to enter replay.
    const uses = [],
      related = [];
    for (const use of singles) {
      this.#execution.checkEach();
      const region = slot(use.properties[0], true).region;
      const { grouped, linked, component, affected } = region;
      if (!grouped && !affected && component && !linked)
        use.replayRegion = region;
      if (grouped || (!linked && component)) uses.push(use);
      if (grouped) related.push(use);
    }
    if (!groups.length && !booleans.size && !uses.length) return;
    return {
      uses,
      related,
      booleans,
      operands,
      links: links.filter(({ object }) => {
        this.#execution.checkEach();
        return slot(object, false).region.grouped;
      }),
    };
  }

  // Re-evaluate the specific uses of a disputed filler together. If the
  // class or datatype still holds outside those uses, parallel restrictions
  // must not keep one another's incompatible conclusion alive.
  #withdrawCircularUses(singles, previous) {
    const C = OWL_VOCABULARY.Class,
      D = RDFS_VOCABULARY.Datatype;
    const counts = new Map(),
      disputed = new Set();
    const queries = new Map(),
      targets = new Set();
    for (const use of singles) {
      this.#execution.checkEach();
      const property = use.properties[0],
        quad = use.fillers[0],
        f = quad.object;
      const cls = this.#fact(f, C),
        data = this.#fact(f, D);
      const rule = this.#restrictionRule(property, quad);
      if (isXsdDatatype(f)) continue;
      const isClass = this.#roleProofs.has(cls),
        isData = this.#roleProofs.has(data);
      if (!isClass && !isData) continue;
      counts.set(cls, (counts.get(cls) ?? 0) + 1);
      const dp = this.#fact(property, OWL_VOCABULARY.DatatypeProperty),
        op = this.#fact(property, OWL_VOCABULARY.ObjectProperty);
      if (isClass && isData) {
        // Dormant uses can join the shared exclusion below. Only an
        // installed selection can be masking another forward proof.
        if (this.#roleProofs.uses(rule)) {
          disputed.add(cls);
          disputed.add(data);
        }
      } else if (!this.#roleProofs.has(isClass ? dp : op)) continue;
      for (const fact of [cls, data, dp, op]) targets.add(fact);
      queries.set(rule, {
        cls,
        data,
        dp,
        op,
        use,
      });
    }
    if (!queries.size) return;
    // A single group may also justify an undisputed sibling. Retain
    // that path when projecting away the disputed forward conclusions.
    const prefix = this.#roleProofScope + "|restriction|forward|";
    const stable = this.#roleProofs.withoutRules(
      new Set(targets),
      (rule) => queries.has(rule),
      undefined,
      (rule, fact) => rule.startsWith(prefix) && disputed.has(fact),
    );
    const losing = new Set();
    // Activation is a condition on the filler. Once it is disputed,
    // a dormant consumer can also supply evidence against a proposed role.
    for (const { cls, data, dp, op } of queries.values()) {
      this.#execution.checkEach();
      if (
        !disputed.has(cls) ||
        stable.has(dp) ||
        stable.has(op) ||
        stable.has(cls) === stable.has(data)
      )
        continue;
      losing.add(stable.has(cls) ? data : cls);
    }
    const removed = losing.size
      ? this.#roleProofs.withdrawOutputs(losing, "restriction|forward")
      : undefined;
    for (const [rule, { cls }] of queries) {
      this.#execution.checkEach();
      if (counts.get(cls) < 2) {
        queries.delete(rule);
      }
    }
    if (!queries.size) return;
    // Only actual proofs can supply a role here. An annotation domain
    // contributes no class evidence. Domain and Boolean proofs can remain
    // grounded through another group after all disputed uses are removed.
    const outside = this.#roleProofs.withoutRules(targets, (rule) =>
      queries.has(rule),
    );
    const withdrawn = new Map(),
      current = new Map();
    for (const [rule, { cls, data, dp, op, use }] of queries) {
      this.#execution.checkEach();
      if (
        outside.has(cls) === outside.has(data) ||
        outside.has(dp) === outside.has(op)
      )
        continue;
      if (outside.has(cls) !== outside.has(op)) {
        // Keep the entire selection out of both queues for this pass.
        // Another property must not reinstall it from a sibling's old role.
        const held = outside.has(cls) ? cls : data;
        const excluded = outside.has(cls) ? data : cls;
        let suppliers = current.get(excluded);
        if (!suppliers) {
          suppliers = previous?.get(excluded) ?? new Set();
          // Only the same direction and conclusion are withheld. A
          // declaration cannot by itself restore what this rule just lost.
          for (const supplier of removed?.get(excluded) ?? []) {
            this.#execution.checkEach();
            suppliers.add(supplier);
          }
          current.set(excluded, suppliers);
        }
        use.held = { fact: held, withdrawn: suppliers };
        if (this.#roleProofs.uses(rule)) withdrawn.set(rule, undefined);
      }
    }
    if (withdrawn.size) this.#roleProofs.replaceBatch(withdrawn);
    return current;
  }

  // Both singleton settlement and grouped replay can reactivate several
  // occurrences of a single property/filler pair. Exclude the challenged
  // rules together. Otherwise the siblings alternate between each other's
  // property and filler premises, despite unchanged outside evidence.
  #restrictionWaveEvidence(wave, withdrawals) {
    let requests;
    for (const use of wave) {
      this.#execution.checkEach();
      const group = use.use ?? use;
      if (!withdrawals && !group.shared) continue;
      const key = group.shared ?? group;
      if (requests?.has(key)) continue;
      requests ??= new Map();
      const p = group.properties[0],
        quad = group.fillers[0];
      const exclude = group.shared ?? new Set([this.#restrictionRule(p, quad)]);
      const targets = new Set([
        this.#fact(p, OWL_VOCABULARY.DatatypeProperty),
        this.#fact(p, OWL_VOCABULARY.ObjectProperty),
        this.#fact(quad.object, RDFS_VOCABULARY.Datatype),
        this.#fact(quad.object, OWL_VOCABULARY.Class),
      ]);
      requests.set(key, { exclude, targets });
    }
    if (requests)
      return this.#roleProofs.projectChallenges(requests, withdrawals);
  }

  // This is a reachability query, never a choice between object and data.
  // A logical domain requires a class under either reading. Retain the
  // component for owner exclusion without installing a provisional fact.
  #collectRequiredDomains(
    singles,
    groups,
    independentRoles,
    domains,
    domainClaims,
    requiredDomains,
  ) {
    if (!domains.size) return;
    const DP = OWL_VOCABULARY.DatatypeProperty,
      OP = OWL_VOCABULARY.ObjectProperty;
    const logical = new Set(),
      inheritedFillers = new Map();
    const specificRoles = new Map();
    for (const group of singles) {
      this.#execution.checkEach();
      const p = group.properties[0],
        term = group.fillers[0].object,
        component = this.#propertyComponent(p);
      const independent = this.#uniqueFillerRole(term, independentRoles);
      if (independent && domains.get(this.#termIndexKey(term)) !== component) {
        logical.add(component);
        recordConsensus(specificRoles, component, independent);
      }
      const data = independentRoles.has(this.#fact(p, DP));
      const object =
        p.termType === "BlankNode" || independentRoles.has(this.#fact(p, OP));
      if (data !== object)
        recordConsensus(
          inheritedFillers,
          this.#termIndexKey(term),
          data ? DP : OP,
        );
    }
    // A grounded specific use can also establish a direct filler for a
    // second property. Reserve its domain before a weaker reading of
    // the same target becomes visible, without seeding a property fact.
    const directFillers = new Map();
    for (const use of singles) {
      this.#execution.checkEach();
      const role = specificRoles.get(
        this.#propertyComponent(use.properties[0]),
      );
      const key = this.#termIndexKey(use.fillers[0].object);
      if (role && !use.held && !inheritedFillers.has(key))
        recordConsensus(directFillers, key, role);
    }
    // A group with fully grounded, agreeing fillers can establish that
    // its properties are logical even before the group itself publishes.
    for (const group of groups) {
      let agreed;
      for (const { object } of group.fillers) {
        this.#execution.checkEach();
        const role = this.#uniqueFillerRole(object, independentRoles);
        if (!role || (agreed && agreed !== role)) {
          agreed = undefined;
          break;
        }
        agreed = role;
      }
      if (!agreed) continue;
      for (const p of group.properties) {
        this.#execution.checkEach();
        logical.add(this.#propertyComponent(p));
      }
    }
    // Only eligible specific uses can carry logical grounding further.
    // A domain's own target must not be used to select the owner. Do
    // not infer a category by distance or turn this reachability check
    // into an installed premise. Follow each incidence once.
    const consumers = new Map(),
      outputs = new Map(),
      ready = new Set(),
      disputedOwners = new Set();
    for (const group of singles) {
      this.#execution.checkEach();
      const owner = this.#propertyComponent(group.properties[0]);
      const key = this.#termIndexKey(group.fillers[0].object);
      if (group.held) continue;
      if (!consumers.has(key)) consumers.set(key, []);
      consumers.get(key).push(owner);
      if (domains.has(key)) {
        // A prospective domain cannot suppress the very independent
        // alternative its owner must read to resolve the dispute. Wait
        // for non-domain support before following another domain into it.
        if (
          domains.get(key) === owner &&
          (inheritedFillers.get(key) ?? directFillers.get(key)) === DP
        )
          disputedOwners.add(owner);
        continue;
      }
      if (inheritedFillers.get(key) || directFillers.get(key)) ready.add(key);
      if (
        inheritedFillers.has(key) ||
        directFillers.has(key) ||
        this.#uniqueFillerRole(group.fillers[0].object, independentRoles)
      )
        continue;
      if (!outputs.has(owner)) outputs.set(owner, []);
      outputs.get(owner).push(key);
    }
    for (const { key, owner } of domainClaims) {
      this.#execution.checkEach();
      if (logical.has(owner)) ready.add(key);
      else {
        if (!outputs.has(owner)) outputs.set(owner, []);
        outputs.get(owner).push(key);
      }
    }
    for (const key of ready)
      for (const owner of consumers.get(key) ?? []) {
        this.#execution.checkEach();
        if (
          logical.has(owner) ||
          (domains.has(key) && disputedOwners.has(owner))
        )
          continue;
        logical.add(owner);
        for (const target of outputs.get(owner) ?? []) {
          this.#execution.checkEach();
          ready.add(target);
        }
      }
    // Different owners agree on the class even though none is its
    // sole origin. Filter eligibility before folding their identities.
    for (const { key, owner } of domainClaims) {
      this.#execution.checkEach();
      if (logical.has(owner)) recordConsensus(requiredDomains, key, owner);
    }
  }

  // At most two changes per target: first owner, then multiple owners.
  // Reachability flows from the equivalence subject to its object.
  #domainConsequences(requiredDomains, equivalences) {
    const domainPaths = new Map();
    // Trace directed consequences to closure. Keep each owner distinct
    // from other sources of the same consequence, including on cycles.
    if (equivalences.length && requiredDomains.size) {
      const next = new Map(),
        queue = [];
      for (const link of equivalences) {
        this.#execution.checkEach();
        const source = this.#termIndexKey(link.subject);
        if (!next.has(source)) next.set(source, []);
        next.get(source).push(this.#termIndexKey(link.object));
      }
      for (const [key, owner] of requiredDomains) {
        this.#execution.checkEach();
        queue.push([key, owner]);
      }
      for (const [key, owner] of queue)
        for (const child of next.get(key) ?? []) {
          this.#execution.checkEach();
          const previous = domainPaths.get(child);
          if (previous === owner || previous === null) continue;
          recordConsensus(domainPaths, child, owner);
          queue.push([child, domainPaths.get(child)]);
        }
    }

    return domainPaths;
  }

  // Keep the result of each owner query local to that owner. The index
  // shares common live proofs and rechecks only unresolved memberships.
  #independentDomainViews(ranked, ownerDomains) {
    const C = OWL_VOCABULARY.Class,
      D = RDFS_VOCABULARY.Datatype;
    const ownerRequests = new Map();
    if (ownerDomains.size) {
      for (const group of ranked) {
        this.#execution.checkEach();
        const owner = this.#propertyComponent(group.properties[0]);
        const exclude = ownerDomains.get(owner);
        if (!exclude) continue;
        if (!ownerRequests.has(owner))
          ownerRequests.set(owner, { exclude, targets: new Set() });
        const target = group.fillers[0].object,
          view = ownerRequests.get(owner).targets;
        view.add(this.#fact(target, C));
        view.add(this.#fact(target, D));
      }
    }
    return this.#roleProofs.projectChallenges(ownerRequests);
  }

  // A positive propagation wave visits just the consumers of newly supported
  // facts. Wake once per fact in the wave. The enclosing fixed point handles
  // retractions and competing selections without recursive propagation.
  async #settleSingletons(singles, groups, links, mark, operands) {
    if (!singles.length) return {};
    const independentRoles = this.#restrictionEvidence(singles, links);
    const regionSeeds = new Map();
    const C = OWL_VOCABULARY.Class,
      D = RDFS_VOCABULARY.Datatype,
      DP = OWL_VOCABULARY.DatatypeProperty,
      OP = OWL_VOCABULARY.ObjectProperty;
    const claims = new Map(),
      consumers = new Map(),
      blocked = new Set(),
      pendingLinks = new Set();
    const projectedFillers = new Map();
    const pairs = new Map();
    for (const use of singles) {
      this.#execution.checkEach();
      const p = this.#termIndexKey(use.properties[0]),
        f = this.#termIndexKey(use.fillers[0].object);
      if (!pairs.has(p)) pairs.set(p, new Map());
      const peers = pairs.get(p);
      const previous = peers.get(f);
      if (previous) {
        previous.shared ??= new Set([
          this.#restrictionRule(previous.properties[0], previous.fillers[0]),
        ]);
        previous.shared.add(
          this.#restrictionRule(use.properties[0], use.fillers[0]),
        );
        use.shared = previous.shared;
      } else peers.set(f, use);
    }
    const domains = new Map(),
      domainClaims = [],
      domainRules = new Map(),
      ownerDomains = new Map();
    const settledProperties = new Map(),
      requiredDomains = new Map(),
      anchoredRanges = new Map();
    const admits = (selected, role) =>
      selected === undefined || selected === role;
    const admission = {
      premises: (quad) => projectedFillers.get(quad),
      forward: (term, role, prop) => {
        if (prop && !admission.property(prop, role)) return false;
        const key = this.#termIndexKey(term);
        if (requiredDomains.has(key) && role === DP) return false;
        return (
          admits(admission.selection?.filler(key), role) &&
          admits(claims.get(key), role)
        );
      },
      reverse: (prop, term, role) => {
        const key = this.#termIndexKey(prop);
        const decision = settledProperties.has(key)
          ? settledProperties.get(key)
          : admission.selection?.property(key);
        if (!admits(decision, role)) return false;
        const filler = this.#termIndexKey(term);
        if (independentRoles.has(this.#fact(term, role === DP ? D : C)))
          return true;
        if (!admits(admission.selection?.filler(filler), role)) return false;
        return (
          role !== OP ||
          domains.get(filler) !== this.#propertyComponent(prop) ||
          admission.grounded?.has(this.#fact(term, C)) ||
          claims.get(filler) === OP ||
          (domainRules.get(filler) &&
            this.#roleProofs.independent(
              this.#fact(term, C),
              domainRules.get(filler),
            ))
        );
      },
      property: (term, role) => {
        const key = this.#termIndexKey(term);
        return admits(
          settledProperties.has(key)
            ? settledProperties.get(key)
            : admission.selection?.property(key),
          role,
        );
      },
    };
    const watch = (task, term, types) => {
      for (const type of types) {
        const fact = this.#fact(term, type);
        let waiting = consumers.get(fact);
        if (!waiting) consumers.set(fact, (waiting = []));
        waiting.push(task);
      }
    };
    let pending = new Set();
    // The local queue propagates category additions. Proof notifications
    // still reach subscribers on every identity change. Revisit an already
    // delivered input in the next pass so alternatives cannot monopolize
    // this drain or repeatedly scan an unchanged positive fan-out.
    const delivered = new Set();
    const wake = (fact) => {
      if (delivered.has(fact)) {
        this.#roleRules.revisit(fact);
        return;
      }
      delivered.add(fact);
      for (const task of consumers.get(fact) ?? []) {
        this.#execution.checkEach();
        if (!task.waiting) (task.fillers ? pending : pendingLinks).add(task);
      }
    };
    const drain = async ({ simultaneous = false, withdrawals } = {}) => {
      delivered.clear();
      // Share a grounded property with its other restrictions before
      // its conditional range or domain can mask their common filler.
      while (pending.size || pendingLinks.size || withdrawals?.size) {
        // Detach this frontier. Readers woken even by a single transfer
        // must see the same evidence when their own turn begins. Drain
        // independent uses before allowing weaker links to compete.
        const wave = pending;
        pending = new Set();
        // A challenged decision retires prior claims together with the
        // new selections. Readers cannot observe a withdrawal-only gap.
        const projection = this.#restrictionWaveEvidence(wave, withdrawals);
        const batch = withdrawals ?? new Map();
        withdrawals = undefined;
        for (const task of wave) {
          const yielded = this.#execution.cooperate();
          if (yielded) await yielded;
          const quad = task.fillers[0];
          if (claims.get(this.#termIndexKey(quad.object)) === null) {
            blocked.add(task);
            continue;
          }
          this.#selectRestriction(task.properties[0], quad, mark, {
            batch,
            projection: projection?.get(task.shared ?? task),
            admission,
          });
        }
        if (batch.size) this.#roleProofs.replaceBatch(batch, wake);
        if (pending.size && simultaneous) continue;
        const edges = new Map();
        for (const task of pendingLinks) {
          const yielded = this.#execution.cooperate();
          if (yielded) await yielded;
          pendingLinks.delete(task);
          this.#selectRoleLink(task, mark, undefined, edges);
        }
        if (edges.size) this.#roleProofs.replaceBatch(edges, wake);
      }
    };
    const conditionalTargets = new Set(),
      equivalentFillers = new Set(),
      pendingEquivalences = new Map(),
      domainEquivalences = new Map(),
      rangeSuppliers = new Map(),
      rangeMembers = new Map(),
      rangedComponents = new Set(),
      equivalences = [];
    for (const link of links) {
      this.#execution.checkEach();
      const equivalent =
        link.predicate.value === OWL_VOCABULARY.equivalentClass;
      watch(link, link.subject, equivalent ? [D, C] : [DP, OP]);
      if (equivalent) {
        equivalences.push(link);
        continue;
      }
      if (
        this.#roleProofs.has(
          this.#fact(link.subject, OWL_VOCABULARY.AnnotationProperty),
        )
      )
        continue;
      const key = this.#termIndexKey(link.object);
      const object =
        link.subject.termType === "BlankNode" ||
        independentRoles.has(this.#fact(link.subject, OP));
      const data = independentRoles.has(this.#fact(link.subject, DP));
      if (object || data) {
        if (object !== data && link.predicate.value === RDFS_VOCABULARY.range)
          recordConsensus(anchoredRanges, key, data ? DP : OP);
        continue;
      }
      conditionalTargets.add(this.#fact(link.object, C));
      if (link.predicate.value === RDFS_VOCABULARY.domain) {
        const owner = this.#propertyComponent(link.subject);
        const rule = this.#roleLinkRule(link);
        domainClaims.push({ key, owner });
        recordConsensus(domains, key, owner);
        recordConsensus(domainRules, key, rule);
        if (!ownerDomains.has(owner)) ownerDomains.set(owner, new Set());
        ownerDomains.get(owner).add(rule);
      } else {
        conditionalTargets.add(this.#fact(link.object, D));
        const component = this.#propertyComponent(link.subject);
        rangedComponents.add(component);
        if (!rangeSuppliers.has(key)) rangeSuppliers.set(key, new Set());
        rangeSuppliers.get(key).add(component);
        if (Array.isArray(component)) {
          if (!rangeMembers.has(component))
            rangeMembers.set(component, new Map());
          const targets = rangeMembers.get(component);
          if (!targets.has(key)) targets.set(key, new Set());
          targets.get(key).add(this.#termIndexKey(link.subject));
        }
      }
    }
    this.#collectRequiredDomains(
      singles,
      groups,
      independentRoles,
      domains,
      domainClaims,
      requiredDomains,
    );
    const domainPaths = this.#domainConsequences(requiredDomains, equivalences);
    const groundedUses = new Set();
    const remaining = [],
      components = [];
    for (const group of singles) {
      this.#execution.checkEach();
      const prop = group.properties[0];
      const data = independentRoles.has(this.#fact(prop, DP));
      const object =
        prop.termType === "BlankNode" ||
        independentRoles.has(this.#fact(prop, OP));
      if (data !== object) {
        if (group.replayRegion)
          recordConsensus(regionSeeds, group.replayRegion, data ? DP : OP);
        if (group.held) continue;
        if (equivalences.length || operands?.size || rangeSuppliers.size)
          groundedUses.add(this.#restrictionRule(prop, group.fillers[0]));
        if (
          prop.termType === "BlankNode" ||
          this.#roleProofs.anchored(this.#fact(prop, data ? DP : OP))
        )
          pending.add(group);
        else {
          components.push(group);
          continue;
        }
        const term = group.fillers[0].object;
        if (domainPaths.has(this.#termIndexKey(term)))
          projectedFillers.set(group.fillers[0], independentRoles);
        this.#claimFiller(claims, term, data ? DP : OP, independentRoles);
      } else remaining.push(group);
    }
    const inheritedClaims = new Map();
    for (const group of components) {
      this.#execution.checkEach();
      const p = group.properties[0],
        term = group.fillers[0].object;
      const key = this.#termIndexKey(term);
      if (!claims.has(key) && !requiredDomains.has(key))
        this.#claimFiller(
          inheritedClaims,
          term,
          independentRoles.has(this.#fact(p, DP)) ? DP : OP,
          independentRoles,
        );
    }
    for (const [key, role] of inheritedClaims) {
      this.#execution.checkEach();
      claims.set(key, role);
    }
    for (const [key] of requiredDomains) {
      this.#execution.checkEach();
      if (claims.get(key) === DP) claims.delete(key);
    }
    // An independently grounded property can supply a filler's role
    // before an otherwise eligible filler-only guess becomes committed.
    await drain({ simultaneous: true });
    for (const group of components) {
      this.#execution.checkEach();
      pending.add(group);
    }
    await drain();
    // A previous pass may have installed a Boolean proof from a grounded
    // restriction. Retain its operands as independent of competing uses.
    // The projection can visit other premises, but only the operands can
    // gain priority over an inherited candidate here.
    if (operands?.size && groundedUses.size) {
      const targets = new Set();
      for (const fact of operands) {
        this.#execution.checkEach();
        targets.add(fact);
      }
      const supported = this.#roleProofs.withoutLocalRules(
        "restriction",
        targets,
        groundedUses,
      );
      for (const fact of operands) {
        this.#execution.checkEach();
        if (supported.has(fact)) independentRoles.add(fact);
      }
    }
    // Declared and inherited properties have now supplied their fillers.
    // Keep those proofs in the snapshot used to qualify equivalences.
    // A merely possible source can delay an unresolved use, but it cannot
    // remove a direct vote from a contest between independently typed uses.
    const groundedRoles =
      this.#roleProofs.hasExternalProofs ||
      (groundedUses.size && (equivalences.length || rangeSuppliers.size))
        ? this.#restrictionEvidence(singles, links, groundedUses)
        : independentRoles;
    admission.grounded = groundedRoles;
    if (equivalences.length) {
      const potential = new Set();
      for (const family of [remaining, groups])
        for (const use of family)
          for (const { object } of use.fillers) {
            this.#execution.checkEach();
            potential.add(this.#termIndexKey(object));
          }
      for (const { subject, object } of equivalences) {
        this.#execution.checkEach();
        if (this.#uniqueFillerRole(subject, groundedRoles)) {
          equivalentFillers.add(this.#termIndexKey(object));
          conditionalTargets.add(this.#fact(object, C));
          conditionalTargets.add(this.#fact(object, D));
        } else {
          const key = this.#termIndexKey(subject);
          // A domain has the same category under either property reading.
          // A range must wait for its property, never the other way round.
          if (domains.has(key)) {
            conditionalTargets.add(this.#fact(object, C));
            recordConsensus(
              domainEquivalences,
              this.#termIndexKey(object),
              domains.get(key),
            );
          } else if (potential.has(key) || rangeSuppliers.has(key))
            recordConsensus(
              pendingEquivalences,
              this.#termIndexKey(object),
              potential.has(key) || rangeSuppliers.get(key).size !== 1
                ? null
                : rangeSuppliers.get(key).values().next().value,
            );
        }
      }
    }
    const stale = new Map();
    const ranked = this.#rankSingletonRestrictions(
      remaining,
      independentRoles,
      conditionalTargets,
      stale,
      requiredDomains,
      equivalentFillers,
    );
    // Capture all facts before publishing another restriction. Every
    // consumer reads the same eligibility, including ranges owned by
    // different components and forward claims on a shared filler.
    const ownerViews = this.#independentDomainViews(ranked, ownerDomains);
    const candidates = [];
    for (const group of ranked) {
      this.#execution.checkEach();
      const prop = group.properties[0],
        quad = group.fillers[0],
        term = quad.object;
      const property = this.#termIndexKey(prop),
        component = this.#propertyComponent(prop);
      const filler = this.#termIndexKey(term);
      const independent = this.#uniqueFillerRole(term, independentRoles);
      const outside =
        (domainEquivalences.get(filler) === component ||
          domainPaths.get(filler) === component) &&
        claims.has(filler);
      const projected = outside ? groundedRoles : ownerViews.get(component);
      const role = this.#uniqueFillerRole(term, projected);
      if (outside) projectedFillers.set(quad, groundedRoles);
      else if (projected && role && role === independent)
        projectedFillers.set(quad, independentRoles);
      const grounded =
        groundedRoles === independentRoles
          ? independent
          : this.#uniqueFillerRole(term, groundedRoles);
      if (
        grounded &&
        !independent &&
        !requiredDomains.has(filler) &&
        this.#roleProofs.importedAnchoredTransfer(
          this.#fact(term, grounded === DP ? D : C),
        )
      ) {
        recordConsensus(claims, filler, grounded);
      }
      const dual = this.#hasBothPropertyRoles(prop, independentRoles);
      const pendingEquivalent =
        pendingEquivalences.has(filler) &&
        pendingEquivalences.get(filler) !== component;
      const needsRangeCheck =
        rangedComponents.has(component) &&
        (pendingEquivalences.has(filler) || domainEquivalences.has(filler));
      const pending =
        pendingEquivalent ||
        (role === OP &&
          domainEquivalences.has(filler) &&
          domainEquivalences.get(filler) !== component);
      const conditional =
        role &&
        !outside &&
        conditionalTargets.has(this.#fact(term, role === DP ? C : D));
      const typed =
        isXsdDatatype(term) ||
        independentRoles.has(this.#fact(term, C)) ||
        independentRoles.has(this.#fact(term, D));
      candidates.push({
        group,
        property,
        component,
        filler,
        role,
        independent,
        grounded,
        dual,
        typed,
        dualFiller:
          !role &&
          (isXsdDatatype(term) ||
            (projected ?? this.#roleProofs).has(this.#fact(term, D))) &&
          (projected ?? this.#roleProofs).has(this.#fact(term, C)),
        equivalence:
          equivalentFillers.has(filler) &&
          independent === role &&
          !domains.has(filler),
        builtin: isXsdDatatype(term),
        linked:
          (role && operands?.has(this.#fact(term, role === DP ? D : C))) ||
          domains.has(filler) ||
          rangeSuppliers.has(filler) ||
          equivalentFillers.has(filler),
        inherited: claims.has(filler),
        anchor:
          isXsdDatatype(term) ||
          Boolean(
            independent &&
            this.#roleProofs.anchored(
              this.#fact(term, independent === DP ? D : C),
            ),
          ),
        self:
          domains.get(filler) === component &&
          !grounded &&
          claims.get(filler) !== OP,
        held: Boolean(group.held) || claims.get(filler) === null,
        split: group.split,
        contested: group.contested,
        outranked: group.outranked,
        pending,
        conditional,
        otherConstraint: domains.has(filler) || equivalentFillers.has(filler),
        requiresArbitration:
          equivalentFillers.has(filler) || pendingEquivalent || needsRangeCheck,
      });
    }
    const seeds = new Map(claims);
    const choose = (resolved) =>
      selectPreserveRoles(
        candidates,
        rangeSuppliers,
        seeds,
        regionSeeds,
        () => this.#execution.checkEach(),
        {
          domains: requiredDomains,
          anchoredRanges,
          rangeMembers,
          objectRole: OP,
          resolved,
        },
      );
    let selection = choose();
    admission.selection = selection;
    const delayedProperties = new Set(),
      disputedFillers = new Set();
    const provisional = [],
      fallback = [],
      rangeChallenges = [];
    for (const {
      group,
      property,
      filler,
      role,
      independent,
      held,
    } of candidates) {
      this.#execution.checkEach();
      const use = selection.use(group);
      if (selection.filler(filler) === null) claims.set(filler, null);
      const prop = group.properties[0],
        term = group.fillers[0].object;
      if (
        selection.property(property) === null &&
        !independent &&
        !seeds.has(filler)
      )
        disputedFillers.add(filler);
      if (use.delayed) {
        delayedProperties.add(property);
        if (!independent) disputedFillers.add(filler);
      }
      if (group.held) continue;
      if (held) {
        blocked.add(group);
        continue;
      }
      watch(group, prop, [DP, OP]);
      watch(group, term, [D, C]);
      if (role) {
        group.waiting = use.waiting;
        if (!group.waiting) pending.add(group);
        else if (group.contested) fallback.push(group);
        else if (use.opposedRange) rangeChallenges.push(group);
        else provisional.push(group);
      } else if (
        this.#roleProofs.hasSupportOrRule(this.#fact(prop, DP)) ||
        this.#roleProofs.hasSupportOrRule(this.#fact(prop, OP))
      )
        fallback.push(group);
    }
    const ties = new Set(),
      waiting = new Set(),
      waitingConsumers = new Set();
    // A lower-tier reader of a disputed filler also has to hold its
    // siblings. A later P3 decision can invalidate the property itself.
    if (disputedFillers.size)
      for (const { property, filler, held } of candidates) {
        this.#execution.checkEach();
        if (
          !held &&
          disputedFillers.has(filler) &&
          selection.specific(property) === undefined
        )
          waitingConsumers.add(property);
      }
    for (const group of ranked) {
      this.#execution.checkEach();
      const key = this.#termIndexKey(group.properties[0]);
      if (selection.property(key) === null || delayedProperties.has(key)) {
        group.waiting = true;
        pending.delete(group);
        ties.add(group);
      } else if (
        waitingConsumers.has(key) ||
        disputedFillers.has(this.#termIndexKey(group.fillers[0].object))
      ) {
        // A direct supplier may establish its own role, but its transfer
        // to this shared filler must wait for the other suppliers.
        group.waiting = true;
        pending.delete(group);
        waiting.add(group);
      }
    }
    await drain({
      simultaneous: true,
      withdrawals: stale.size ? stale : undefined,
    });
    if (ties.size) {
      // Resolve the independent wave to closure before reading any
      // contested supplier. A waiting transfer cannot support its own
      // source, but another restriction can establish that source.
      let settled = independentRoles;
      if (waiting.size || pendingEquivalences.size) {
        for (const group of ranked) {
          this.#execution.checkEach();
          if (
            group.held ||
            group.waiting ||
            ties.has(group) ||
            waiting.has(group) ||
            blocked.has(group)
          )
            continue;
          groundedUses.add(
            this.#restrictionRule(group.properties[0], group.fillers[0]),
          );
        }
        if (groundedUses.size)
          settled = this.#restrictionEvidence(singles, links, groundedUses);
      }
      // Pending sources only postpone a decision. A surviving indirect
      // proof activates the equivalence. Without one, restore an otherwise
      // unopposed direct use before considering the conditional fallback.
      const restored = new Map();
      if (pendingEquivalences.size) {
        for (const { subject, object } of equivalences) {
          this.#execution.checkEach();
          if (this.#uniqueFillerRole(subject, settled))
            equivalentFillers.add(this.#termIndexKey(object));
        }
        for (const group of ties) {
          this.#execution.checkEach();
          const filler = group.fillers[0].object;
          const key = this.#termIndexKey(filler);
          if (
            group.outranked ||
            (domains.get(key) ===
              this.#propertyComponent(group.properties[0]) &&
              !independentRoles.has(this.#fact(filler, C))) ||
            !pendingEquivalences.has(key) ||
            equivalentFillers.has(key)
          )
            continue;
          const role = this.#uniqueFillerRole(filler, settled);
          if (role) {
            const property = this.#termIndexKey(group.properties[0]);
            const prior = selection.property(property);
            if (prior !== undefined && !restored.has(property))
              restored.set(property, prior);
            recordConsensus(restored, property, role);
          }
        }
      }
      const hints = this.#independentRangeRoles(
        ties,
        links,
        this.#singletonEvidence(
          singles,
          links,
          blocked,
          independentRoles,
          ties,
        ),
        delayedProperties,
        equivalentFillers,
      );
      // Independent consumers have settled. A typed constraint can now
      // settle a disagreement without using the challenged restrictions
      // to justify the constraint itself. A lone direct vote still beats
      // a conditional filler when there is no such constraint.
      const roleFor = (group) => {
        const property = group.properties[0];
        const component = this.#propertyComponent(property);
        if (hints.has(component)) return hints.get(component);
        const key = this.#termIndexKey(property);
        return restored.has(key) ? restored.get(key) : selection.property(key);
      };
      // An independently resolved property changes the strength and
      // eligibility of every transfer that reads it. Compare its siblings
      // again before releasing the held candidates into the same batch.
      const resolved = new Map();
      for (const group of ties) {
        this.#execution.checkEach();
        const property = group.properties[0],
          key = this.#termIndexKey(property);
        const decision = roleFor(group);
        settledProperties.set(key, decision ?? null);
        if (decision && decision !== selection.property(key))
          resolved.set(key, decision);
      }
      if (resolved.size) {
        selection = choose(resolved);
        admission.selection = selection;
        for (const { group, filler, property } of candidates) {
          this.#execution.checkEach();
          if (selection.filler(filler) === null) claims.set(filler, null);
          else if (!seeds.has(filler)) {
            claims.delete(filler);
            if (!group.held && blocked.delete(group)) waiting.add(group);
          }
          if (
            waitingConsumers.has(property) &&
            selection.property(property) === null
          ) {
            settledProperties.set(property, null);
            waiting.delete(group);
            ties.add(group);
          }
        }
      }
      // A settled use can supply a stronger fact in the next generation.
      // Otherwise retain the winning category of the original evidence.
      for (const group of waiting) {
        this.#execution.checkEach();
        const property = group.properties[0];
        const data = settled.has(this.#fact(property, DP));
        const object = settled.has(this.#fact(property, OP));
        if (data && object) continue;
        const role = data
          ? DP
          : object
            ? OP
            : selection.supplier(this.#termIndexKey(property));
        const winner = selection.filler(
          this.#termIndexKey(group.fillers[0].object),
        );
        if (role && admits(winner, role))
          this.#claimFiller(
            claims,
            group.fillers[0].object,
            role,
            independentRoles,
          );
      }
      for (const group of ties) {
        this.#execution.checkEach();
        const role = settledProperties.get(
          this.#termIndexKey(group.properties[0]),
        );
        // A held member did not cast its transfer in the provisional
        // ballot. Include it alongside the other waiting proposals now,
        // unless an independent higher tier already owns this filler.
        const target = this.#termIndexKey(group.fillers[0].object);
        const held =
          delayedProperties.has(this.#termIndexKey(group.properties[0])) &&
          !seeds.has(target);
        if (role && (held || admits(selection.filler(target), role)))
          this.#claimFiller(
            claims,
            group.fillers[0].object,
            role,
            independentRoles,
          );
      }
      const withdrawn = new Map();
      for (const group of ties) {
        this.#execution.checkEach();
        if (group.held) continue;
        const property = group.properties[0],
          quad = group.fillers[0];
        const role = settledProperties.get(this.#termIndexKey(property));
        // The tie pass owns these selections. Neither replay nor the
        // provisional queue may reinstall a withdrawn reverse vote.
        blocked.delete(group);
        group.unresolved = !role;
        if (
          claims.get(this.#termIndexKey(quad.object)) !== null &&
          role &&
          (role === this.#uniqueFillerRole(quad.object) ||
            this.#roleProofs.has(this.#fact(property, role)))
        ) {
          group.waiting = false;
          pending.add(group);
        } else {
          const rule = this.#restrictionRule(property, quad);
          if (this.#roleProofs.uses(rule)) withdrawn.set(rule, undefined);
        }
      }
      for (const group of waiting) {
        this.#execution.checkEach();
        if (group.held) continue;
        group.waiting = false;
        pending.add(group);
      }
      await drain({
        simultaneous: true,
        withdrawals: withdrawn.size ? withdrawn : undefined,
      });
    }
    for (const level of [rangeChallenges, provisional, fallback]) {
      if (level === fallback && groups.length && fallback.length > 1)
        this.#holdOpposedGroupTransfers(
          singles,
          fallback,
          ties,
          selection,
          claims,
        );
      for (const group of level) {
        this.#execution.checkEach();
        if (ties.has(group)) continue;
        group.waiting = false;
        pending.add(group);
      }
      await drain({ simultaneous: level === rangeChallenges });
    }
    if (blocked.size) {
      // Reconsider opposing claims only with evidence surviving outside
      // these choices. Neither a blocked singleton nor a later group votes.
      const { retained, excluded, domains } = this.#singletonEvidence(
        singles,
        links,
        blocked,
        independentRoles,
      );
      const settled = this.#restrictionEvidence(blocked, [], retained);
      for (const fact of domains.keys()) {
        this.#execution.checkEach();
        if (settled.has(fact)) domains.delete(fact);
        else settled.add(fact);
      }
      // Check opposition against the same snapshot. A disputed range cannot
      // veto replay. Another unopposed selection can independently supply
      // a domain for this filler, so keep its rule in the projection.
      const opposing = new Set();
      for (const group of blocked) {
        this.#execution.checkEach();
        const quad = group.fillers[0],
          filler = quad.object,
          role = this.#uniqueFillerRole(filler, settled);
        if (role) {
          const other = this.#fact(filler, role === DP ? C : D);
          if (!this.#roleProofs.has(other)) continue;
          opposing.add(other);
        }
        excluded.add(this.#restrictionRule(group.properties[0], quad));
      }
      const outside = opposing.size
        ? this.#roleProofs.withoutRules(
            opposing,
            (rule) => excluded.has(rule),
            settled,
          )
        : undefined;
      const batch = new Map();
      for (const group of blocked) {
        this.#execution.checkEach();
        // A common domain proves a class, even when the property has
        // competing uses. Feeding that class back into the same subproperty
        // component would let the component pick its own property role.
        const quad = group.fillers[0],
          property = group.properties[0];
        const role = this.#uniqueFillerRole(quad.object, settled);
        const rule = this.#restrictionRule(property, quad);
        if (!this.#beginRoleRule(rule, false)) continue;
        if (
          role &&
          admission.property(property, role) &&
          !outside?.has(this.#fact(quad.object, role === DP ? C : D)) &&
          property.termType === "NamedNode" &&
          domains.get(this.#fact(quad.object, C)) !==
            this.#propertyComponent(property) &&
          !settled.has(this.#fact(property, DP)) &&
          !settled.has(this.#fact(property, OP))
        )
          mark(property, role, [this.#fact(quad.object, role === DP ? D : C)]);
        this.#finishRoleRule(rule, undefined, undefined, batch);
      }
      this.#roleProofs.replaceBatch(batch, wake);
      await drain();
    }
    return { claims, selection, admission };
  }

  // At fallback, an earlier group can have supplied a property without
  // supplying its filler. Project away grouped choices together, including
  // their component transfers. Only properties that lose all outside
  // support participate in this last tier. A tie must reach every reader
  // before the first transfer can make its sibling appear ineligible.
  #holdOpposedGroupTransfers(singles, fallback, ties, selection, claims) {
    const DP = OWL_VOCABULARY.DatatypeProperty,
      OP = OWL_VOCABULARY.ObjectProperty;
    const retained = new Set(),
      targets = new Set(),
      candidates = [];
    for (const use of fallback) {
      this.#execution.checkEach();
      if (ties.has(use)) continue;
      const p = use.properties[0],
        term = use.fillers[0].object,
        key = this.#termIndexKey(term);
      if (
        selection.property(this.#termIndexKey(p)) !== undefined ||
        selection.filler(key) !== undefined ||
        claims.has(key) ||
        isXsdDatatype(term) ||
        this.#roleProofs.has(this.#fact(term, OWL_VOCABULARY.Class)) ||
        this.#roleProofs.has(this.#fact(term, RDFS_VOCABULARY.Datatype))
      )
        continue;
      const data = this.#fact(p, DP),
        object = this.#fact(p, OP);
      const hasData = this.#roleProofs.has(data);
      if (hasData === this.#roleProofs.has(object)) continue;
      targets.add(data);
      targets.add(object);
      candidates.push({ key, data, object, role: hasData ? DP : OP });
    }
    if (candidates.length < 2) return;
    for (const use of singles) {
      this.#execution.checkEach();
      retained.add(this.#restrictionRule(use.properties[0], use.fillers[0]));
    }
    const outside = this.#roleProofs.withoutLocalRules(
      "restriction",
      targets,
      retained,
    );
    const votes = new Map();
    for (const { key, data, object, role } of candidates) {
      this.#execution.checkEach();
      if (!outside.has(data) && !outside.has(object))
        recordConsensus(votes, key, role);
    }
    for (const [key, role] of votes) {
      this.#execution.checkEach();
      if (role === null) claims.set(key, null);
    }
  }

  // A dual declaration permits a category at each use, but neither
  // category transfers to another property or to an unknown filler.
  #hasBothPropertyRoles(property, roles) {
    return (
      roles.has(this.#fact(property, OWL_VOCABULARY.DatatypeProperty)) &&
      roles.has(this.#fact(property, OWL_VOCABULARY.ObjectProperty))
    );
  }

  #propertyComponent(property) {
    if (property.termType === "NamedNode") {
      const component = this.#propertyComponents?.get(property.value);
      if (component !== undefined) return component;
    }
    return this.#termIndexKey(property);
  }

  #singletonEvidence(singles, links, blocked, independentRoles, ties) {
    const retained = new Set(),
      excluded = new Set(),
      split = new Set(),
      domains = new Map();
    for (const group of singles) {
      this.#execution.checkEach();
      if (blocked.has(group) || group.held) continue;
      const property = group.properties[0],
        quad = group.fillers[0];
      const rule = this.#restrictionRule(property, quad);
      if (!group.split && !ties?.has(group)) retained.add(rule);
      else if (this.#roleProofs.uses(rule)) {
        excluded.add(rule);
        const role = this.#uniqueFillerRole(quad.object, independentRoles);
        if (role && this.#roleProofs.has(this.#fact(property, role)))
          split.add(this.#propertyComponent(property));
      }
    }
    // Both alternatives establish a class domain throughout a linked
    // component. Remember the supplier so it cannot justify itself.
    if (split.size)
      for (const link of links) {
        this.#execution.checkEach();
        if (link.predicate.value !== RDFS_VOCABULARY.domain) continue;
        const component = this.#propertyComponent(link.subject);
        const fact = this.#fact(link.object, OWL_VOCABULARY.Class);
        if (
          split.has(component) &&
          this.#roleProofs.uses(this.#roleLinkRule(link)) &&
          this.#roleProofs.has(fact)
        )
          recordConsensus(domains, fact, component);
      }
    return { retained, excluded, domains };
  }

  // Anonymous ranges supply their own type. Named equivalents must agree
  // on one category. These constraints rank existing choices only.
  #independentRangeRoles(
    ties,
    links,
    { retained, domains },
    delayedProperties,
    equivalentFillers,
  ) {
    const ranges = [],
      hints = new Map(),
      requesters = new Set(),
      targets = new Set(),
      properties = new Map(),
      conditional = new Map(),
      linked = new Set();
    const collect = (property) => {
      const key = this.#termIndexKey(property);
      if (properties.has(key)) return;
      properties.set(key, property);
      targets.add(this.#fact(property, OWL_VOCABULARY.DatatypeProperty));
      targets.add(this.#fact(property, OWL_VOCABULARY.ObjectProperty));
    };
    for (const group of ties) {
      this.#execution.checkEach();
      const property = group.properties[0];
      const component = this.#propertyComponent(property);
      requesters.add(component);
      collect(property);
      if (delayedProperties.has(this.#termIndexKey(property))) {
        const key = this.#termIndexKey(group.fillers[0].object);
        if (equivalentFillers.has(key)) {
          if (!conditional.has(component))
            conditional.set(component, new Set());
          conditional.get(component).add(key);
        }
        if (Array.isArray(component) && !linked.has(component)) {
          linked.add(component);
          for (const value of component) {
            this.#execution.checkEach();
            collect({ termType: "NamedNode", value });
          }
        }
      }
    }
    // Under either property reading a domain must denote a class. A range
    // on that exact subject and target must respect the same constraint.
    const mandatory = new Map();
    for (const link of links) {
      this.#execution.checkEach();
      if (link.predicate.value !== RDFS_VOCABULARY.domain) continue;
      if (
        this.#roleProofs.has(
          this.#fact(link.subject, OWL_VOCABULARY.AnnotationProperty),
        )
      )
        continue;
      const key = this.#termIndexKey(link.subject);
      if (!mandatory.has(key)) mandatory.set(key, new Set());
      mandatory.get(key).add(this.#termIndexKey(link.object));
    }
    const repeated = new Set(),
      alternativeTargets = new Set();
    for (const link of links) {
      this.#execution.checkEach();
      if (
        link.predicate.value !== RDFS_VOCABULARY.range ||
        !SUBJECT_TERM_TYPES.has(link.object.termType)
      )
        continue;
      const component = this.#propertyComponent(link.subject);
      if (!requesters.has(component)) continue;
      collect(link.subject);
      ranges.push(link);
      const key = this.#termIndexKey(link.object);
      if (conditional.get(component)?.has(key)) {
        repeated.add(key);
        alternativeTargets.add(this.#fact(link.object, OWL_VOCABULARY.Class));
        alternativeTargets.add(
          this.#fact(link.object, RDFS_VOCABULARY.Datatype),
        );
      }
    }
    const peers = new Map(),
      excluded = new Set();
    const connect = (a, b) => {
      const key = this.#termIndexKey(a);
      if (!peers.has(key)) peers.set(key, new Set());
      peers.get(key).add(b);
    };
    if (ranges.length)
      for (const link of links) {
        this.#execution.checkEach();
        const { subject, predicate, object } = link;
        // A conditional equivalence cannot rank its own filler twice.
        // Project away that derivation, keeping any other supplier of
        // the same range, including another property's range rule.
        if (
          predicate.value === OWL_VOCABULARY.equivalentClass &&
          repeated.has(this.#termIndexKey(object))
        ) {
          excluded.add(this.#roleLinkRule(link));
        }
        if (
          predicate.value !== OWL_VOCABULARY.equivalentClass ||
          subject.termType !== "NamedNode" ||
          object.termType !== "NamedNode"
        )
          continue;
        connect(subject, object);
        connect(object, subject);
      }

    // Visit each shared or cyclic component once and project only the
    // requested terms. A property cannot be evidence for its own choice.
    const components = new Map(),
      members = [];
    for (const { object } of ranges) {
      this.#execution.checkEach();
      const key = this.#termIndexKey(object);
      if (components.has(key)) continue;
      const component = new Set([object]);
      members.push(component);
      components.set(key, component);
      for (const term of component) {
        this.#execution.checkEach();
        targets.add(this.#fact(term, OWL_VOCABULARY.Class));
        targets.add(this.#fact(term, RDFS_VOCABULARY.Datatype));
        for (const peer of peers.get(this.#termIndexKey(term)) ?? []) {
          this.#execution.checkEach();
          const peerKey = this.#termIndexKey(peer);
          if (!components.has(peerKey)) {
            components.set(peerKey, component);
            component.add(peer);
          }
        }
      }
    }
    // Both views read the same unmodified graph. Only the repeated
    // range requires an alternative to its own equivalence.
    const distinct = excluded.size
      ? this.#roleProofs.withoutLocalRules(
          "restriction",
          alternativeTargets,
          retained,
          excluded,
        )
      : undefined;
    const outside = this.#roleProofs.withoutLocalRules(
      "restriction",
      targets,
      retained,
    );
    // A component may have acquired a role while its contested use waited.
    for (const property of properties.values()) {
      this.#execution.checkEach();
      const data = outside.has(
        this.#fact(property, OWL_VOCABULARY.DatatypeProperty),
      );
      const object = outside.has(
        this.#fact(property, OWL_VOCABULARY.ObjectProperty),
      );
      if (data !== object)
        recordConsensus(
          hints,
          this.#propertyComponent(property),
          data
            ? OWL_VOCABULARY.DatatypeProperty
            : OWL_VOCABULARY.ObjectProperty,
        );
    }
    // An equivalent term can be a range for several properties. Delay the
    // domain test until we know which component is asking for its type.
    const roles = new Map(),
      suppliers = new Map();
    for (const component of members) {
      for (const term of component) {
        this.#execution.checkEach();
        const cls = this.#fact(term, OWL_VOCABULARY.Class);
        if (outside.has(cls))
          recordConsensus(roles, component, OWL_VOCABULARY.ObjectProperty);
        else if (domains.has(cls))
          recordConsensus(suppliers, component, domains.get(cls));
        if (
          isXsdDatatype(term) ||
          outside.has(this.#fact(term, RDFS_VOCABULARY.Datatype))
        )
          recordConsensus(roles, component, OWL_VOCABULARY.DatatypeProperty);
      }
    }
    for (const { subject, object } of ranges) {
      this.#execution.checkEach();
      const property = this.#propertyComponent(subject);
      if (this.#hasBothPropertyRoles(subject, outside)) continue;
      const key = this.#termIndexKey(object);
      if (
        mandatory.get(this.#termIndexKey(subject))?.has(key) &&
        !isXsdDatatype(object) &&
        !outside.has(this.#fact(object, RDFS_VOCABULARY.Datatype))
      ) {
        recordConsensus(hints, property, OWL_VOCABULARY.ObjectProperty);
        continue;
      }
      // The equivalence remains usable by a separate range consumer.
      // Only a repeated conditional target needs its own surviving proof.
      if (
        conditional.get(property)?.has(key) &&
        !isXsdDatatype(object) &&
        !distinct?.has(this.#fact(object, OWL_VOCABULARY.Class)) &&
        !distinct?.has(this.#fact(object, RDFS_VOCABULARY.Datatype))
      )
        continue;
      const component = components.get(key);
      const role = roles.get(component);
      if (role !== undefined) recordConsensus(hints, property, role);
      if (suppliers.has(component) && suppliers.get(component) !== property)
        recordConsensus(hints, property, OWL_VOCABULARY.ObjectProperty);
    }
    return hints;
  }

  #restrictionEvidence(groups, links, retained) {
    const targets = new Set();
    const property = (term) => {
      this.#execution.checkEach();
      targets.add(this.#fact(term, OWL_VOCABULARY.ObjectProperty));
      targets.add(this.#fact(term, OWL_VOCABULARY.DatatypeProperty));
    };
    const filler = (term) => {
      this.#execution.checkEach();
      targets.add(this.#fact(term, OWL_VOCABULARY.Class));
      targets.add(this.#fact(term, RDFS_VOCABULARY.Datatype));
    };
    for (const group of groups) {
      for (const term of group.properties) property(term);
      for (const { object } of group.fillers) filler(object);
    }
    for (const { subject, predicate, object } of links) {
      this.#execution.checkEach();
      if (predicate.value === OWL_VOCABULARY.equivalentClass) filler(subject);
      else property(subject);
      // The grouped projection also needs links between two uses, even
      // when neither intermediate term occurs directly in a restriction.
      if (retained) filler(object);
    }
    return this.#roleProofs.withoutLocalRules("restriction", targets, retained);
  }

  #restrictionRule(property, quad) {
    return `${this.#roleProofScope}|restriction|${termKey(property)}|${quadKey(quad)}`;
  }

  #claimFiller(claims, object, preference, independentRoles) {
    if (
      !SUBJECT_TERM_TYPES.has(object.termType) ||
      isXsdDatatype(object) ||
      independentRoles.has(this.#fact(object, OWL_VOCABULARY.Class)) ||
      independentRoles.has(this.#fact(object, RDFS_VOCABULARY.Datatype))
    )
      return;
    recordConsensus(claims, this.#termIndexKey(object), preference);
  }

  // Collect one vote per unambiguous group before committing any of them.
  // A property shared by groups with opposite votes cannot pass a preference
  // on to another property by being visited first.
  #resolveGroupRoles(groups, singles, links, claims = new Map()) {
    const DP = OWL_VOCABULARY.DatatypeProperty,
      OP = OWL_VOCABULARY.ObjectProperty,
      C = OWL_VOCABULARY.Class,
      D = RDFS_VOCABULARY.Datatype;
    // Keep independently selected singletons, dropping any that depended on
    // a grouped conclusion when computing the grounded closure.
    const retained = new Set(),
      votes = new Map(),
      unresolved = new Map(),
      withdrawals = new Map();
    for (const group of singles) {
      this.#execution.checkEach();
      // A weaker grouped assignment cannot break a direct singleton tie.
      if (group.unresolved)
        unresolved.set(
          this.#termIndexKey(group.properties[0]),
          group.properties[0],
        );
      retained.add(
        this.#restrictionRule(group.properties[0], group.fillers[0]),
      );
    }
    // One projection governs the entire group decision. Collect obsolete
    // reverse edges now, but keep the graph stable until all votes are in.
    const independentRoles = this.#restrictionEvidence(
      groups.concat(singles),
      links,
      retained,
    );
    // A held use can still receive evidence from a link supported by
    // another member of the group. Do not feed that evidence back as
    // an independent reverse vote or overwrite it in the forward pass.
    const held = new Map();
    for (const use of singles) {
      this.#execution.checkEach();
      if (use.held && this.#roleProofs.has(use.held.fact)) {
        const term = use.fillers[0].object;
        held.set(this.#termIndexKey(term), {
          role: use.held.fact === this.#fact(term, C) ? OP : DP,
          withdrawn: use.held.withdrawn,
        });
      }
    }
    for (const term of unresolved.values()) {
      this.#execution.checkEach();
      for (const type of [DP, OP])
        this.#roleProofs.withdrawSelections(
          this.#fact(term, type),
          "restriction",
          retained,
          withdrawals,
        );
    }
    // Collect claims on untyped fillers first. A dual-typed filler already
    // has evidence for both roles and cannot be assigned a preference.
    for (const group of groups) {
      const forced = new Set();
      for (const term of group.properties) {
        this.#execution.checkEach();
        const data = independentRoles.has(this.#fact(term, DP));
        const object =
          term.termType === "BlankNode" ||
          independentRoles.has(this.#fact(term, OP));
        if (data !== object) forced.add(data ? DP : OP);
      }
      if (forced.size !== 1) {
        group.mixed = forced.size > 1;
        continue;
      }
      const [preference] = forced;
      group.propertyRole = preference;
      for (const { object } of group.fillers) {
        this.#execution.checkEach();
        this.#claimFiller(claims, object, preference, independentRoles);
      }
    }
    const disputed = new Set(),
      contested = new Set(),
      owners = new Set();
    for (const group of groups) {
      let role;
      const preference = group.propertyRole;
      for (const quad of group.fillers) {
        this.#execution.checkEach();
        const key = this.#termIndexKey(quad.object);
        const claim =
          claims.has(key) &&
          !independentRoles.has(this.#fact(quad.object, C)) &&
          !independentRoles.has(this.#fact(quad.object, D))
            ? claims.get(key)
            : undefined;
        // A shared filler with opposing claims cannot supply a vote to
        // another property just because one group is evaluated first.
        if (claim === null) {
          claims.delete(key);
          contested.add(key);
          for (const type of [C, D]) {
            this.#roleProofs.withdrawSelections(
              this.#fact(quad.object, type),
              "restriction",
              retained,
              withdrawals,
            );
          }
        }
        // If another group agrees on a role, a group that needs the
        // disputed choice cannot preempt it by supplying a contrary fact.
        if (contested.has(key) || (group.mixed && claim)) {
          (group.contestedFillers ??= new Set()).add(quad);
          continue;
        }
        const vote =
          claim ?? this.#uniqueFillerRole(quad.object, independentRoles);
        if (preference && preference === vote) {
          role = group.preference = preference;
          continue;
        }
        if (!vote || group.preference) continue;
        if (role === undefined) role = vote;
        else if (role !== vote) role = null;
      }
      group.split = role === null;
      owners.add(group.owner);
      if (!role) continue;
      for (const term of group.properties) {
        this.#execution.checkEach();
        const key = this.#termIndexKey(term);
        if (
          votes.has(key) &&
          votes.get(key) !== role &&
          term.termType !== "BlankNode" &&
          !independentRoles.has(this.#fact(term, OP)) &&
          !independentRoles.has(this.#fact(term, DP)) &&
          !disputed.has(key)
        ) {
          for (const type of [DP, OP])
            this.#roleProofs.withdrawSelections(
              this.#fact(term, type),
              "restriction",
              retained,
              withdrawals,
            );
          disputed.add(key);
        }
        recordConsensus(votes, key, role);
      }
    }
    this.#roleProofs.withdrawOwners(owners, withdrawals);
    return {
      independentRoles,
      disputed,
      votes,
      unresolved,
      contested,
      held,
      batch: withdrawals,
    };
  }

  // A grouped restriction can ground a specific use, a property link or
  // a component, which can in turn support another group. Schedule these
  // dependencies together. Only the original OWL rules publish their proofs.
  async #propagateGroups(
    groups,
    allSingles,
    { uses: singles, links },
    { claims, selection, admission },
    mark,
  ) {
    // An independent proof can cross a boolean expression or an import
    // without the supplying restriction being a replay consumer.
    const {
      independentRoles,
      disputed,
      unresolved,
      contested,
      held,
      batch,
      votes,
    } = this.#resolveGroupRoles(groups, allSingles, links, claims);
    const DP = OWL_VOCABULARY.DatatypeProperty,
      OP = OWL_VOCABULARY.ObjectProperty;
    const D = RDFS_VOCABULARY.Datatype,
      C = OWL_VOCABULARY.Class;
    const properties = new Map(),
      fillers = new Map(),
      components = new Map();
    const slot = (term, property) => {
      const index = property ? properties : fillers;
      const key = this.#termIndexKey(term);
      if (index.has(key)) return index.get(key);
      const data = this.#fact(term, property ? DP : D);
      const object = this.#fact(term, property ? OP : C);
      const builtin = !property && isXsdDatatype(term);
      const inverse = property && term.termType === "BlankNode";
      const knownData = builtin || independentRoles.has(data);
      const knownObject = inverse || independentRoles.has(object);
      const node = {
        term,
        data: builtin ? "" : data,
        object: inverse ? "" : object,
        held: property ? undefined : held.get(key),
        consumers: [],
      };
      if (knownData || knownObject)
        node.role = knownData === knownObject ? null : knownData ? DP : OP;
      index.set(key, node);
      const component =
        property &&
        term.termType === "NamedNode" &&
        this.#propertyComponents?.get(term.value);
      if (component) {
        if (!components.has(component)) components.set(component, []);
        components.get(component).push(node);
      }
      return node;
    };
    const subscribe = (edge) => {
      for (const node of edge.from) {
        this.#execution.checkEach();
        node.consumers.push(edge);
      }
    };
    const register = (group, forward, from, to, preference) => {
      if (!from.length || !to.length) return;
      const owner = group.owner;
      const rule =
        this.#roleProofScope +
        "|restriction|" +
        (forward ? "forward|" : "reverse|") +
        owner;
      if (this.#roleProofs.deferred(rule)) return;
      const edge = { owner, rule, forward, from, to, preference, accepted: [] };
      subscribe(edge);
    };
    for (const group of groups) {
      const propertySources = [],
        targets = [],
        eligibleFillers = [],
        direct = new Set(),
        projected = new Set();
      for (const term of group.properties) {
        this.#execution.checkEach();
        const key = this.#termIndexKey(term);
        const binding = slot(term, true);
        propertySources.push(binding);
        if (!unresolved.has(key) && !disputed.has(key)) {
          targets.push(binding);
          if (votes.get(key)) projected.add(votes.get(key));
        }
        const data = this.#roleProofs.anchored(this.#fact(term, DP));
        const object =
          term.termType === "BlankNode" ||
          this.#roleProofs.anchored(this.#fact(term, OP));
        if (data !== object) direct.add(data ? DP : OP);
      }
      for (const quad of group.fillers) {
        this.#execution.checkEach();
        if (
          SUBJECT_TERM_TYPES.has(quad.object.termType) &&
          !group.contestedFillers?.has(quad)
        )
          eligibleFillers.push(slot(quad.object, false));
      }
      // In a split group the established properties must agree before
      // assigning a filler. An inverse alone cannot override its peers.
      if (direct.size === 1 || (!direct.size && projected.size < 2))
        register(
          group,
          true,
          propertySources,
          eligibleFillers,
          !group.split && direct.size
            ? direct.values().next().value
            : undefined,
        );
      if (!group.split)
        register(group, false, eligibleFillers, targets, group.preference);
    }

    for (const use of singles) {
      this.#execution.checkEach();
      const term = use.properties[0],
        quad = use.fillers[0];
      const key = this.#termIndexKey(quad.object);
      if (
        !SUBJECT_TERM_TYPES.has(quad.object.termType) ||
        use.held ||
        selection?.contested(use.replayRegion) ||
        use.unresolved ||
        contested.has(key) ||
        claims?.get(key) === null ||
        this.#roleProofs.deferred(this.#restrictionRule(term, quad))
      )
        continue;
      const property = slot(term, true),
        filler = slot(quad.object, false);
      property.specific = filler.specific = true;
      subscribe({ from: [property], to: [filler], use });
      subscribe({ from: [filler], to: [property], use });
    }
    for (const use of links) {
      this.#execution.checkEach();
      const { subject, predicate, object } = use;
      const equivalent = predicate.value === OWL_VOCABULARY.equivalentClass;
      if (
        !SUBJECT_TERM_TYPES.has(object.termType) ||
        (!equivalent &&
          this.#roleProofs.has(
            this.#fact(subject, OWL_VOCABULARY.AnnotationProperty),
          ))
      )
        continue;
      if (this.#roleProofs.deferred(this.#roleLinkRule(use))) continue;
      subscribe({
        from: [slot(subject, !equivalent)],
        to: [slot(object, false)],
        use,
        domain: predicate.value === RDFS_VOCABULARY.domain,
      });
    }
    // The full component, including members without restrictions, owns
    // the proof. Only subscribers need slots in this worklist.
    for (const [component, members] of components) {
      this.#execution.checkEach();

      if (members.length > 1)
        subscribe({ from: members, to: members, component });
    }
    const apply = (accepted, refresh = false) => {
      const outside = this.#restrictionWaveEvidence(accepted);
      const changes = new Map(),
        disqualified = refresh ? new Set() : undefined;
      for (const edge of accepted) {
        this.#execution.checkEach();
        if (edge.component) {
          edge.outputs = this.#selectPropertyComponent(
            edge.component,
            changes,
          )?.outputs;
        } else if (edge.use) {
          const use = edge.use;
          if (
            refresh &&
            !this.#roleProofs.uses(
              this.#restrictionRule(use.properties[0], use.fillers[0]),
            )
          )
            continue;
          if (use.fillers)
            edge.outputs = this.#selectRestriction(
              use.properties[0],
              use.fillers[0],
              mark,
              {
                batch: changes,
                disqualified,
                admission,
                projection: outside?.get(use.shared),
              },
            );
          else
            edge.outputs = this.#selectRoleLink(use, mark, undefined, changes);
        } else {
          if (!this.#beginRoleRule(edge.rule, false)) continue;
          const type = edge.forward ? (edge.role === DP ? D : C) : edge.role;
          for (const term of edge.accepted) {
            this.#execution.checkEach();
            if (
              !admission ||
              (edge.forward
                ? admission.forward(term, edge.role)
                : selection.specific(this.#termIndexKey(term)) === undefined ||
                  admission.property(term, edge.role))
            )
              mark(term, type, edge.inputs);
          }
          edge.outputs = this.#finishRoleRule(
            edge.rule,
            undefined,
            edge.owner,
            changes,
          );
          batch.delete(edge.rule);
        }
      }
      if (refresh) this.#roleProofs.refreshSelections(changes, disqualified);
      else if (changes.size) this.#roleProofs.replaceBatch(changes);
    };
    await resolveRoleWaves(
      [properties, fillers],
      this.#execution,
      apply,
      (fact) => this.#roleProofs.has(fact),
    );
    // Owners still present here were not selected in any wave.
    if (batch.size) this.#roleProofs.replaceBatch(batch);
  }

  #uniqueFillerRole(filler, roles = this.#roleProofs) {
    const data =
      isXsdDatatype(filler) ||
      roles.has(this.#fact(filler, RDFS_VOCABULARY.Datatype));
    const cls = roles.has(this.#fact(filler, OWL_VOCABULARY.Class));
    if (data === cls) return undefined;
    return data
      ? OWL_VOCABULARY.DatatypeProperty
      : OWL_VOCABULARY.ObjectProperty;
  }

  // A property role inferred from a filler can activate its own domain
  // and make that filler ambiguous. Prefer a still-unambiguous independent
  // use, withdrawing only the competing provisional selection before replay.
  #rankSingletonRestrictions(
    groups,
    independentRoles,
    conditionalTargets,
    stale,
    requiredDomains,
    equivalentFillers,
  ) {
    if (groups.length < 2) return groups;
    const definite = [],
      ambiguous = [],
      dependencies = new Map(),
      builtin = new Set(),
      choices = new Map();
    const DP = OWL_VOCABULARY.DatatypeProperty,
      OP = OWL_VOCABULARY.ObjectProperty;
    for (const group of groups) {
      this.#execution.checkEach();
      const filler = group.fillers[0].object;
      const role = this.#uniqueFillerRole(filler);
      if (!role) {
        ambiguous.push(group);
        continue;
      }
      definite.push(group);
      const key = this.#termIndexKey(group.properties[0]);
      if (
        role === DP &&
        isXsdDatatype(filler) &&
        !conditionalTargets.has(this.#fact(filler, OWL_VOCABULARY.Class))
      )
        builtin.add(key);
      const independent = this.#uniqueFillerRole(filler, independentRoles);
      if (
        !independent &&
        requiredDomains.get(this.#termIndexKey(filler)) ===
          this.#propertyComponent(group.properties[0])
      )
        continue;
      if (
        independent !== role ||
        (!isXsdDatatype(filler) &&
          !this.#roleProofs.anchored(
            this.#fact(
              filler,
              role === DP ? RDFS_VOCABULARY.Datatype : OWL_VOCABULARY.Class,
            ),
          ) &&
          !equivalentFillers.has(this.#termIndexKey(filler)))
      ) {
        if (!dependencies.has(key)) dependencies.set(key, []);
        dependencies.get(key).push(filler);
        continue;
      }
      recordConsensus(choices, key, role);
    }
    for (const group of definite) {
      this.#execution.checkEach();
      const filler = group.fillers[0].object,
        role = this.#uniqueFillerRole(filler);
      const type =
        role === DP ? RDFS_VOCABULARY.Datatype : OWL_VOCABULARY.Class;
      const other =
        role === DP ? OWL_VOCABULARY.Class : RDFS_VOCABULARY.Datatype;
      const key = this.#termIndexKey(group.properties[0]);
      const direct =
        isXsdDatatype(filler) ||
        this.#roleProofs.anchored(this.#fact(filler, type));
      group.split = choices.get(key) === null;
      group.outranked = group.split && role === OP && builtin.has(key);
      group.contested =
        group.split &&
        (group.outranked ||
          !direct ||
          conditionalTargets.has(this.#fact(filler, other)));
    }
    for (const group of ambiguous) {
      this.#execution.checkEach();
      const property = group.properties[0];
      const rule = this.#restrictionRule(property, group.fillers[0]);
      if (!this.#roleProofs.uses(rule)) continue;
      const key = this.#termIndexKey(property);
      // With no independent family-wide vote, retain proofs from other
      // properties and exclude only this property's own sibling selections.
      if (!choices.has(key) && dependencies.has(key)) {
        // A projection can only withdraw the current choice for a different
        // role. Leave already grounded shared proofs alone.
        const targets = new Set();
        let competing = false;
        for (const filler of dependencies.get(key)) {
          this.#execution.checkEach();
          const role = this.#uniqueFillerRole(filler);
          if (role && !this.#roleProofs.has(this.#fact(property, role)))
            competing = true;
          targets.add(this.#fact(filler, OWL_VOCABULARY.Class));
          targets.add(this.#fact(filler, RDFS_VOCABULARY.Datatype));
        }
        if (!competing) {
          choices.set(key, null);
          continue;
        }
        const outside = this.#roleProofs.withoutLocalRules(
          "restriction|" + termKey(property),
          targets,
        );
        let candidate;
        for (const filler of dependencies.get(key)) {
          this.#execution.checkEach();
          const role = this.#uniqueFillerRole(filler, outside);
          if (!role || role !== this.#uniqueFillerRole(filler)) continue;
          if (candidate && role !== candidate) {
            candidate = null;
            break;
          }
          candidate = role;
        }
        choices.set(key, candidate);
      }
      const choice = choices.get(key);
      if (
        !choice ||
        this.#roleProofs.has(this.#fact(property, choice)) ||
        this.#roleProofs.anchored(this.#fact(property, choice === DP ? OP : DP))
      )
        continue;
      stale.set(rule, undefined);
    }
    return definite.concat(ambiguous);
  }

  /** CP 2: use the same declaration normalization, without reading annotations. */
  async discoverDeclarationsAndImports() {
    this.#discoverRdfsRoles();
    await this.#readDeclarations(false);
    await this.#propagateRdfsRoles();
    await this.#readOntologyHeader(false);
  }

  async interpret() {
    this.#discoverRdfsRoles();
    await this.#readDeclarations();
    if (this.#configuration.parsingMode === "preserve")
      await this.#discoverOwlUseRoles();
    await this.#propagateRdfsRoles();
    if (
      this.#configuration.parsingMode === "compatible" &&
      this.#rdfReconstructionPolicy.usesJavaResourcePropertyTyping
    ) {
      // Java dispatches resource assertions before translating restrictions.
      // A property expression recovered inside a restriction does not type the predicate.
      this.#javaAssertionObjectPropertyIris = new Set(this.#objectPropertyIris);
      // A local range can type a resource assertion without becoming a
      // declaration that excludes data-valued uses in later expressions.
      for (const iri of this.#javaRangeEvidence.objects) {
        this.#execution.checkEach();
        if (!this.#propertyCategories(iri).length)
          this.#javaAssertionObjectPropertyIris.add(iri);
      }
      if (
        this.#javaPunnedPropertyRoles ||
        this.#javaRangeEvidence?.properties.size
      )
        this.#javaAssertionDataPropertyIris = new Set(this.#dataPropertyIris);
    }
    await this.#readOntologyHeader();
    // Java consumes owl:hasSelf while translating an expression for a real
    // axiom. An eager scan of disconnected expressions would erase the literal
    // before its anonymous-subject annotation handler sees it.
    const selfStatements =
      this.#configuration.parsingMode === "compatible" &&
      this.#rdfReconstructionPolicy.recoversUnusedSelfRestrictions
        ? this.#dataset.match(
            null,
            rdfDataFactory.namedNode(OWL_VOCABULARY.hasSelf),
            null,
            null,
          )
        : undefined;
    // Load the restriction now so its named properties are available to
    // domain reconstruction. Only an actual use may claim a nested inverse.
    if (
      this.#javaRangeEvidence &&
      this.#dataset.match(
        null,
        rdfDataFactory.namedNode(RDF_VOCABULARY.type),
        rdfDataFactory.namedNode(OWL_VOCABULARY.AllDisjointProperties),
        null,
      ).size &&
      this.#dataset.match(
        null,
        rdfDataFactory.namedNode(OWL_VOCABULARY.inverseOf),
        null,
        null,
      ).size
    )
      this.#javaPreload = [];
    const deferredAncestors = selfStatements?.size
      ? this.#deferredExpressionAncestors(selfStatements)
      : undefined;
    const deferredClasses =
      await this.#readExpressionDefinitions(deferredAncestors);
    this.#javaPreload = undefined;
    await this.#readNamedDatatypeRestrictions();
    await this.#readRetainedRdfs();
    await this.#readClassAxioms();
    // The Java list translators establish property roles before domain
    // and characteristic handlers run. A restriction expression alone does not.
    if (this.#javaAssertionObjectPropertyIris) await this.#readNaryAxioms();
    await this.#readPropertyAxioms();
    this.#javaResourceOrder = undefined;
    if (!this.#javaAssertionObjectPropertyIris) await this.#readNaryAxioms();
    const unclaimedTypes = await this.#readKeysAndAssertions();
    for (const base of this.#reifiedSelfSubclasses?.values() ?? []) {
      this.#addAxiomWithAnnotationGroups(
        this.#dataFactory.getOWLSubClassOfAxiom(
          await this.#classExpression(base.subject, 0),
          await this.#classExpression(base.object, 0, true),
        ),
        await this.#axiomAnnotationGroups(base),
      );
    }
    // Definition preloading does not claim an inverse expression. Wait for
    // all actual owners, including lists that follow a data-list reading.
    for (const key of this.#javaListInverses ?? []) {
      this.#execution.checkEach();
      if (this.#javaInverseUses?.has(key)) continue;
      const inverse = this.#objectPropertyExpressionCache.get(key);
      this.#transaction.addAxiom(
        this.#dataFactory.getOWLInverseObjectPropertiesAxiom(
          inverse,
          inverse.inverse,
        ),
      );
    }
    if (deferredClasses)
      await this.#finishDeferredClassDefinitions(
        deferredClasses,
        selfStatements ?? [],
      );
    if (unclaimedTypes.length) {
      // Java visits every child of an annotation source before matching
      // properties and targets. Only matched children decorate the owner.
      for (const source of this.#javaAnnotationSources) {
        this.#execution.checkEach();
        for (const child of this.#javaAnnotationChildren.get(source) ?? []) {
          this.#execution.checkEach();
          this.#javaAnnotationSources.add(child);
        }
      }
      await this.#readAssertions(unclaimedTypes);
    }
    await this.#accountForUnconsumedTriples();
  }

  async #finishDeferredClassDefinitions(classes, selfStatements) {
    const unowned = new Set();
    for (const quad of selfStatements) {
      this.#execution.checkEach();
      if (
        quad.subject.termType !== "BlankNode" ||
        quad.object.termType !== "Literal" ||
        this.#isConsumed(quad) ||
        this.#reificationNodes.has(this.#termIndexKey(quad.subject))
      )
        continue;
      unowned.add(this.#termIndexKey(quad.subject));
      if (this.#configuration.loadAnnotationAxioms) {
        this.#addAxiomWithAnnotationGroups(
          this.#dataFactory.getOWLAnnotationAssertionAxiom(
            this.#dataFactory.getOWLAnnotationProperty(
              this.#iri.create(OWL_VOCABULARY.hasSelf),
            ),
            this.#annotationSubject(quad.subject),
            this.#literal(quad.object),
          ),
          await this.#axiomAnnotationGroups(quad),
        );
      }
      this.#consume(quad);
    }
    for (const term of classes) {
      if (!unowned.has(this.#termIndexKey(term))) {
        await this.#classExpression(term, 0);
        continue;
      }
      // The native reader recognized the restriction node and property slot,
      // but no owning axiom requested an ObjectHasSelf expression.
      for (const quad of this.#outgoing(term, RDF_VOCABULARY.type))
        if (
          quad.object.termType === "NamedNode" &&
          (quad.object.value === OWL_VOCABULARY.Restriction ||
            quad.object.value === OWL_VOCABULARY.Class)
        )
          this.#consume(quad);
      for (const quad of this.#outgoing(term, OWL_VOCABULARY.onProperty))
        this.#consume(quad);
      const yielded = this.#execution.cooperate();
      if (yielded) await yielded;
    }
  }

  #deferredExpressionAncestors(statements) {
    const edges = new Set([
      RDF_VOCABULARY.first,
      RDF_VOCABULARY.rest,
      OWL_VOCABULARY.intersectionOf,
      OWL_VOCABULARY.unionOf,
      OWL_VOCABULARY.complementOf,
      OWL_VOCABULARY.someValuesFrom,
      OWL_VOCABULARY.allValuesFrom,
      OWL_VOCABULARY.onClass,
    ]);
    const visited = new Set();
    const pending = Array.from(statements, ({ subject }) => subject);
    while (pending.length) {
      this.#execution.checkEach();
      const term = pending.pop();
      if (term.termType !== "BlankNode") continue;
      const key = this.#termIndexKey(term);
      if (visited.has(key)) continue;
      visited.add(key);
      for (const { subject, predicate } of this.#dataset.match(
        null,
        null,
        term,
        null,
      )) {
        if (subject.termType === "BlankNode" && edges.has(predicate.value))
          pending.push(subject);
      }
    }
    return visited;
  }

  #recordRdfsRole(term, type, origin = "use") {
    if (type === RDF_VOCABULARY.Property) {
      requireNamedNode(term, "An RDF property role requires an IRI");
      this.#rdfsPropertyIris.add(term.value);
    } else this.#rdfsClassTerms.set(termKey(term), term);
    const key = `${type}:${termKey(term)}`;
    if (this.#rdfsRoles.get(key)?.origin === "declaration") return;
    this.#rdfsRoles.set(
      key,
      Object.freeze({
        ...(term.termType === "NamedNode"
          ? { iri: term.value }
          : { subject: this.#annotationSubject(term) }),
        type,
        origin,
      }),
    );
  }

  #discoverRdfsRoles() {
    if (this.#configuration.parsingMode !== "preserve") return;
    for (const quad of this.#read.indexedQuads({
      typeValues: [RDF_VOCABULARY.Property, RDFS_VOCABULARY.Class],
    })) {
      this.#execution.checkEach();
      if (quad.object.termType === "NamedNode")
        this.#recordRdfsRole(quad.subject, quad.object.value, "declaration");
    }
  }

  #isRdfsClassOnly(term) {
    return (
      this.#rdfsClassTerms.has(termKey(term)) &&
      !this.#isKnownClassExpressionTerm(term) &&
      !this.#isDataRangeTerm(term)
    );
  }

  #isRdfsPropertyOnly(term) {
    return (
      term.termType === "NamedNode" &&
      this.#rdfsPropertyIris.has(term.value) &&
      this.#propertyCategories(term.value).length === 0
    );
  }

  async #retainedClassTerm(term) {
    if (this.#isKnownClassExpressionTerm(term))
      return this.#classExpression(term, 0);
    if (term.termType === "Literal" || this.#isDataRangeTerm(term))
      throw new OWLSyntaxError(
        "An RDFS class relation requires a class endpoint",
        { reason: "RDF_CLASS_ENDPOINT_INVALID" },
      );
    if (
      term.termType === "BlankNode" &&
      [
        OWL_VOCABULARY.intersectionOf,
        OWL_VOCABULARY.unionOf,
        OWL_VOCABULARY.complementOf,
        OWL_VOCABULARY.oneOf,
        OWL_VOCABULARY.onProperty,
        OWL_VOCABULARY.onProperties,
      ].some((predicate) => this.#outgoing(term, predicate).length)
    )
      return this.#classExpression(term, 0);
    this.#recordRdfsRole(term, RDFS_VOCABULARY.Class);
    return this.#annotationSubject(term);
  }

  async #retainStatement(quad, subject, object) {
    this.#retainedStatements.push(
      Object.freeze({
        subject,
        predicate: this.#iri.create(quad.predicate.value),
        object,
        annotations: Object.freeze(await this.#axiomAnnotations(quad)),
      }),
    );
    this.#consume(quad);
  }

  async #propagateRdfsRoles() {
    if (this.#configuration.parsingMode !== "preserve") return;
    // Linear traversal of explicit relations, seeded by identified generic
    // categories. It infers no membership or logical consequences.
    for (const [predicate, type] of [
      [RDFS_VOCABULARY.subPropertyOf, RDF_VOCABULARY.Property],
      [RDFS_VOCABULARY.subClassOf, RDFS_VOCABULARY.Class],
    ]) {
      // A generic property's domain is an unambiguous class position. Seed
      // it only after property discovery, but before any class propagation or
      // statement dispatch. Discovery does not reject endpoints: imports may
      // supply a more specific role before reconstruction validates the use.
      if (type === RDFS_VOCABULARY.Class) {
        for (const quad of this.#read.indexedQuads({
          predicates: [RDFS_VOCABULARY.domain],
          interval: 1,
        })) {
          if (
            quad &&
            this.#isRdfsPropertyOnly(quad.subject) &&
            quad.object.termType !== "Literal" &&
            !this.#isKnownClassExpressionTerm(quad.object) &&
            !this.#isDataRangeTerm(quad.object)
          )
            this.#recordRdfsRole(quad.object, RDFS_VOCABULARY.Class);
          if (!quad) {
            const yielded = this.#execution.cooperate();
            if (yielded) await yielded;
          }
        }
      }
      const adjacent = new Map();
      const pending = [],
        seen = new Set();
      for (const quad of this.#read.indexedQuads({ predicates: [predicate] })) {
        for (const [left, right] of [
          [quad.subject, quad.object],
          [quad.object, quad.subject],
        ]) {
          const id = termKey(left);
          if (!adjacent.has(id)) adjacent.set(id, []);
          adjacent.get(id).push(right);
          if (
            (type === RDFS_VOCABULARY.Class
              ? this.#isRdfsClassOnly(left)
              : this.#isRdfsPropertyOnly(left)) &&
            !seen.has(id)
          ) {
            this.#recordRdfsRole(left, type);
            seen.add(id);
            pending.push(id);
          }
        }
        {
          const yielded = this.#execution.cooperate();
          if (yielded) await yielded;
        }
      }
      for (let cursor = 0; cursor < pending.length; cursor++) {
        const id = pending[cursor];
        for (const term of adjacent.get(id) ?? []) {
          const yielded = this.#execution.cooperate();
          if (yielded) await yielded;
          if (type === RDFS_VOCABULARY.Class) {
            if (term.termType === "Literal" || this.#isDataRangeTerm(term))
              continue;
            if (this.#isKnownClassExpressionTerm(term)) continue;
          } else {
            if (term.termType !== "NamedNode") continue;
            if (this.#propertyCategories(term.value).length) continue;
          }
          const next = termKey(term);
          if (seen.has(next)) continue;
          this.#recordRdfsRole(term, type);
          seen.add(next);
          pending.push(next);
        }
        {
          const yielded = this.#execution.cooperate();
          if (yielded) await yielded;
        }
      }
    }
  }

  async #readRetainedRdfs() {
    if (this.#configuration.parsingMode !== "preserve") return;
    for (const quad of this.#read.quads) {
      if (this.#isConsumed(quad)) continue;
      const predicate = quad.predicate.value;
      if (
        predicate === RDF_VOCABULARY.type &&
        quad.object.termType === "NamedNode" &&
        [RDF_VOCABULARY.Property, RDFS_VOCABULARY.Class].includes(
          quad.object.value,
        )
      ) {
        await this.#retainStatement(
          quad,
          this.#annotationSubject(quad.subject),
          this.#iri.create(quad.object.value),
        );
      } else if (
        predicate === RDFS_VOCABULARY.subClassOf &&
        [quad.subject, quad.object].some((term) => this.#isRdfsClassOnly(term))
      ) {
        await this.#retainStatement(
          quad,
          await this.#retainedClassTerm(quad.subject),
          await this.#retainedClassTerm(quad.object),
        );
      } else if (
        predicate === RDFS_VOCABULARY.subPropertyOf &&
        [quad.subject, quad.object].some((term) =>
          this.#isRdfsPropertyOnly(term),
        )
      ) {
        if (
          ![quad.subject, quad.object].every((term) =>
            this.#isRdfsPropertyOnly(term),
          )
        )
          throw new OWLSyntaxError(
            "A generic subproperty relation cannot select a specific OWL role",
            { reason: "RDF_AMBIGUOUS_PROPERTY_ROLE" },
          );
        for (const term of [quad.subject, quad.object])
          this.#recordRdfsRole(term, RDF_VOCABULARY.Property);
        await this.#retainStatement(
          quad,
          this.#annotationSubject(quad.subject),
          this.#annotationSubject(quad.object),
        );
      } else if (
        [RDFS_VOCABULARY.domain, RDFS_VOCABULARY.range].includes(predicate) &&
        this.#isRdfsPropertyOnly(quad.subject)
      ) {
        this.#recordRdfsRole(quad.subject, RDF_VOCABULARY.Property);
        if (
          predicate === RDFS_VOCABULARY.range &&
          this.#isDataRangeTerm(quad.object) ===
            (this.#isKnownClassExpressionTerm(quad.object) ||
              this.#isRdfsClassOnly(quad.object))
        )
          throw new OWLSyntaxError(
            "A generic property range does not identify a class or datatype role",
            { reason: "RDF_AMBIGUOUS_RANGE_ROLE" },
          );
        const object =
          predicate === RDFS_VOCABULARY.range &&
          this.#isDataRangeTerm(quad.object)
            ? await this.#dataRange(quad.object, 0)
            : await this.#retainedClassTerm(quad.object);
        await this.#retainStatement(
          quad,
          this.#annotationSubject(quad.subject),
          object,
        );
      } else if (
        predicate === RDF_VOCABULARY.type &&
        this.#isRdfsClassOnly(quad.object)
      ) {
        await this.#retainStatement(
          quad,
          this.#individual(quad.subject),
          await this.#retainedClassTerm(quad.object),
        );
      }
      {
        const yielded = this.#execution.cooperate();
        if (yielded) await yielded;
      }
    }
  }

  sourceStructure() {
    return Object.freeze({
      roles: Object.freeze([...this.#rdfsRoles.values()]),
      statements: Object.freeze([...this.#retainedStatements]),
      expressions: Object.freeze([
        ...this.#classExpressionCache.values(),
        ...this.#dataRangeCache.values(),
        ...this.#objectPropertyExpressionCache.values(),
      ]),
    });
  }

  async #readExpressionDefinitions(deferredAncestors) {
    const deferredClasses = deferredAncestors ? [] : undefined;
    // Keep the first pending resource position while scanning the graph
    // already needed for expressions. Declarations have been consumed and
    // Java holds restriction slots and RDF list cells in separate stores.
    if (
      this.#javaAssertionObjectPropertyIris &&
      this.#dataset.match(
        null,
        rdfDataFactory.namedNode(OWL_VOCABULARY.propertyChainAxiom),
        null,
        null,
      ).size
    )
      this.#javaResourceOrder = {
        subjects: new Map(),
        position: 0,
        last: -1,
        chainMembers: new Set(),
      };
    const preservesOrphanDatatypeUnions =
      this.#configuration.parsingMode === "compatible" &&
      this.#rdfReconstructionPolicy.preservesUnparsedOrphanDatatypeUnions;
    for (const currentQuad of this.#read.quads) {
      const yielded = this.#execution.cooperate();
      if (yielded) await yielded;
      if (this.#javaResourceOrder) this.#trackJavaResource(currentQuad);
      if (
        this.#isConsumed(currentQuad) ||
        currentQuad.subject.termType !== "BlankNode"
      ) {
        continue;
      }
      if (
        currentQuad.predicate.value === RDF_VOCABULARY.type &&
        currentQuad.object.termType === "NamedNode"
      ) {
        if (
          [OWL_VOCABULARY.Class, OWL_VOCABULARY.Restriction].includes(
            currentQuad.object.value,
          )
        ) {
          const orphan =
            preservesOrphanDatatypeUnions &&
            currentQuad.object.value === OWL_VOCABULARY.Class &&
            this.#orphanDatatypeUnion(currentQuad.subject);
          if (orphan) {
            const operands = await this.#rdfList(orphan, (item) => item);
            if (
              operands.length >= 2 &&
              operands.every(
                (item) =>
                  item.termType === "NamedNode" && this.#isDataRangeTerm(item),
              )
            ) {
              // Java consumes the type and collection cells. The union triple
              // remains unparsed because the class has no place in an axiom.
              this.#consume(currentQuad);
              continue;
            }
          }
          if (deferredAncestors?.has(this.#termIndexKey(currentQuad.subject))) {
            this.#anonymousClassNodes.add(termKey(currentQuad.subject));
            deferredClasses.push(currentQuad.subject);
          } else await this.#classExpression(currentQuad.subject, 0);
        } else if (
          [OWL_VOCABULARY.DataRange, RDFS_VOCABULARY.Datatype].includes(
            currentQuad.object.value,
          )
        ) {
          await this.#dataRange(currentQuad.subject, 0);
        }
      } else if (currentQuad.predicate.value === OWL_VOCABULARY.inverseOf) {
        await this.#objectPropertyExpression(currentQuad.subject, 0, true);
      }
    }
    return deferredClasses;
  }

  #orphanDatatypeUnion(subject) {
    const [union] = this.#outgoing(subject, OWL_VOCABULARY.unionOf);
    if (!union || this.#outgoing(subject).length !== 2) return undefined;
    const [first] = this.#outgoing(union.object, RDF_VOCABULARY.first);
    if (
      first?.object.termType === "NamedNode" &&
      this.#isDataRangeTerm(first.object) &&
      this.#dataset.match(null, null, subject, null).size === 0
    )
      return union;
    return undefined;
  }

  async #readNamedDatatypeRestrictions() {
    if (
      this.#configuration.parsingMode !== "compatible" ||
      !this.#rdfReconstructionPolicy.recoversNamedDatatypeRestrictions
    )
      return;
    // OWL 2 RDF-Based Semantics tables 5.7 and 5.9 give a named restriction
    // the same datatype extension as a DatatypeDefinition with that restriction.
    // The OWL 2 DL RDF mapping instead requires an anonymous expression; this
    // is an explicit compatible-mode recovery, never a strict mapping rule.
    for (const currentQuad of this.#read.indexedQuads({
      predicates: [OWL_VOCABULARY.onDatatype],
    })) {
      if (
        currentQuad.subject.termType !== "NamedNode" ||
        !this.#datatypeIris.has(currentQuad.subject.value)
      )
        continue;
      const datatype = this.#dataFactory.getOWLDatatype(
        this.#iri.create(currentQuad.subject.value),
      );
      const restriction = await this.#datatypeRestriction(currentQuad.subject);
      // Both consumed links jointly encode the recovered definition. Preserve
      // reified annotations on either link, including their nested annotations.
      const annotations = [
        ...(await this.#axiomAnnotations(currentQuad)),
        ...(await this.#axiomAnnotations(
          this.#exactlyOne(
            currentQuad.subject,
            OWL_VOCABULARY.withRestrictions,
          ),
        )),
      ];
      this.#transaction.addAxiom(
        this.#dataFactory.getOWLDatatypeDefinitionAxiom(
          datatype,
          restriction,
          annotations,
        ),
      );
      if (this.#configuration.collectWarnings) {
        this.#diagnostics.push({
          code: "RDF_NAMED_DATATYPE_RESTRICTION",
          iri: currentQuad.subject.value,
          message:
            "A named RDF datatype restriction was preserved as a datatype definition",
          severity: "warning",
        });
      }
      {
        const yielded = this.#execution.cooperate();
        if (yielded) await yielded;
      }
    }
  }

  async #readDeclarations(includeAxiomAnnotations = true) {
    const ruleTypes = [];
    const variableTypes = [];
    const variables = new Map();
    const inferredObjectPropertyIris = new Set();
    const declarations = [];
    const explicitObjectPropertyIris = new Set();
    const genericProperties =
      this.#configuration.parsingMode === "compatible" &&
      this.#rdfReconstructionPolicy.recoversRdfPropertyRolesWithoutDeclarations
        ? new Set()
        : null;
    for (const currentQuad of this.#read.indexedQuads({
      typeValues: DECLARATION_TYPE_VALUES,
      interval: CHECK_INTERVAL,
      checkBefore: true,
    })) {
      if (!currentQuad) {
        const yielded = this.#execution.cooperateBatch();
        if (yielded) await yielded;
        continue;
      }
      if (currentQuad.object.termType !== "NamedNode") continue;
      const objectValue = currentQuad.object.value;
      if (
        this.#supportsScopedSwrl &&
        includeAxiomAnnotations &&
        objectValue === SWRL.Variable &&
        currentQuad.subject.termType === "NamedNode"
      ) {
        variableTypes.push(currentQuad);
        variables.set(currentQuad.subject.value, undefined);
      }
      if (
        this.#supportsScopedSwrl &&
        includeAxiomAnnotations &&
        objectValue === SWRL.Imp
      )
        ruleTypes.push(currentQuad);
      const constructorName = DECLARATION_CONSTRUCTORS.get(objectValue);
      if (!constructorName) {
        if (currentQuad.subject.termType === "NamedNode") {
          if (OWL1_OBJECT_PROPERTY_TYPES.has(objectValue)) {
            inferredObjectPropertyIris.add(currentQuad.subject.value);
            this.#objectPropertyIris.add(currentQuad.subject.value);
          } else if (
            genericProperties &&
            objectValue === RDF_VOCABULARY.Property
          ) {
            genericProperties.add(currentQuad.subject.value);
          }
        }
        continue;
      }
      if (currentQuad.subject.termType === "BlankNode") {
        if (objectValue === OWL_VOCABULARY.Class) {
          this.#anonymousClassNodes.add(termKey(currentQuad.subject));
          continue;
        }
        if (objectValue === RDFS_VOCABULARY.Datatype) {
          this.#anonymousDataRangeNodes.add(termKey(currentQuad.subject));
          continue;
        }
        if (objectValue === OWL_VOCABULARY.DataRange) {
          const key = termKey(currentQuad.subject);
          this.#anonymousDataRangeNodes.add(key);
          this.#owl1DataRangeNodes.add(key);
          continue;
        }
        if (objectValue === OWL_VOCABULARY.NamedIndividual) {
          this.#consume(currentQuad);
          continue;
        }
      }
      const subject = requireNamedNode(
        currentQuad.subject,
        "OWL entity declarations require an IRI subject",
        { predicate: currentQuad.predicate.value },
      );
      const role =
        objectValue === OWL_VOCABULARY.DataRange
          ? RDFS_VOCABULARY.Datatype
          : objectValue === OWL_VOCABULARY.OntologyProperty
            ? OWL_VOCABULARY.AnnotationProperty
            : objectValue;
      this.#knownRoles.get(role).add(subject.value);
      declarations.push({ constructorName, currentQuad, subject, role });
      if (
        objectValue === OWL_VOCABULARY.AnnotationProperty ||
        objectValue === OWL_VOCABULARY.OntologyProperty
      ) {
        this.#annotationPropertyIris.add(subject.value);
        if (objectValue === OWL_VOCABULARY.OntologyProperty) {
          this.#ontologyHeaderReferencePropertyIris.add(subject.value);
        }
      } else if (objectValue === OWL_VOCABULARY.Class) {
        this.#classIris.add(subject.value);
      } else if (objectValue === OWL_VOCABULARY.DatatypeProperty) {
        this.#dataPropertyIris.add(subject.value);
      } else if (objectValue === OWL_VOCABULARY.ObjectProperty) {
        this.#objectPropertyIris.add(subject.value);
        explicitObjectPropertyIris.add(subject.value);
      } else if (objectValue === OWL_VOCABULARY.NamedIndividual) {
        this.#individualIris.add(subject.value);
      } else if (objectValue === RDFS_VOCABULARY.Datatype) {
        this.#datatypeIris.add(subject.value);
      }
    }

    if (genericProperties) this.#collectJavaRangeEvidence();
    await this.#resolvePropertyCategoryPunning();
    if (genericProperties?.size) {
      const evidence = this.#propertyEvidenceIndex();
      for (const iri of genericProperties) {
        this.#execution.checkEach();
        const role = evidence.NamedNode.get(iri);
        const declared =
          this.#objectPropertyIris.has(iri) ||
          this.#dataPropertyIris.has(iri) ||
          this.#annotationPropertyIris.has(iri);
        const category = declared
          ? undefined
          : this.#categoryFromRanges(iri, evidence);
        // A propagated superproperty role may govern the subproperty axiom,
        // but cannot erase this property's own typed literal evidence.
        if (category === "data" && iri !== RDF_VOCABULARY.type)
          (this.#javaGenericDataProperties ??= new Set()).add(iri);
        if (declared || category || role?.objectOnlyCharacteristic) {
          genericProperties.delete(iri);
        }
      }
      // Java emits the source domain before restriction and subproperty
      // inference has assigned the property's role in a logical axiom.
      this.#implicitAnnotationDomainIris = genericProperties;
    }
    if (this.#configuration.parsingMode !== "preserve")
      await this.#inferImplicitPropertyCategories();
    // Declaration reifiers use the same complete role table as later axioms.
    if (includeAxiomAnnotations && this.#retainsJavaLiteralRdfType())
      this.#resolveJavaRdfTypeRoles(inferredObjectPropertyIris);
    if (includeAxiomAnnotations) await this.#indexReifications();
    if (ruleTypes.length) {
      await this.#readSwrlRules(ruleTypes, variables);
      for (let index = 0; index < variableTypes.length; index += 1) {
        this.#consume(variableTypes[index]);
        if ((index + 1) % CHECK_INTERVAL === 0) {
          const yielded = this.#execution.cooperateBatch();
          if (yielded) await yielded;
        }
      }
    }
    for (const {
      constructorName,
      currentQuad,
      subject,
      role,
    } of declarations) {
      this.#recordDiscoveredRole(subject, role);
      const entity = this.#dataFactory[constructorName](
        this.#iri.create(subject.value),
      );
      const groups = includeAxiomAnnotations
        ? await this.#axiomAnnotationGroups(currentQuad)
        : [];
      this.#addAxiomWithAnnotationGroups(
        this.#dataFactory.getOWLDeclarationAxiom(entity),
        groups,
      );
      this.#consume(currentQuad);
    }
    // OWL 1 characteristic types identify their subject as an object property;
    // retain that declaration recovery while avoiding a duplicate when the OWL
    // 2 declaration triple is also present.
    for (const iri of inferredObjectPropertyIris) {
      if (
        explicitObjectPropertyIris.has(iri) ||
        this.#configuration.parsingMode === "preserve"
      ) {
        continue;
      }
      this.#transaction.addAxiom(
        this.#dataFactory.getOWLDeclarationAxiom(
          this.#dataFactory.getOWLObjectProperty(this.#iri.create(iri)),
        ),
      );
    }
    this.#declareRdfsClasses();
    this.#declareUntypedProperties();
    if (await this.#inferCompatiblePropertyUses())
      await this.#inferImplicitPropertyCategories();
    this.#declareUndeclaredAnnotationProperties();
    this.#consumeRedundantOwl1Types();
  }

  // Whether a triple using an undeclared predicate can be read as an annotation.
  // A literal object settles it: no object property can hold one. An IRI object
  // is only taken where the subject is a class or a property, because an object
  // property assertion there would have to pun the subject into an individual
  // and so change the ontology's structure; on an individual subject the
  // assertion is a real reading and the triple is left alone.
  #isRecoverableAnnotation(quad, subjectIris, annotationCarriers) {
    return recoverableAnnotation(
      quad.subject,
      quad.object,
      subjectIris.has(quad.subject.value),
      annotationCarriers.size > 0 &&
        annotationCarriers.has(this.#termIndexKey(quad.subject)),
    );
  }

  // OWL 2 Mapping to RDF Graphs admits an annotation assertion only where the
  // predicate is a declared annotation property, and real vocabularies annotate
  // with undeclared ones constantly, so compatible mode declares them. What
  // matters is *when*: this runs in the declaration phase, before any axiom is
  // read.
  //
  // The reason is `owl:Axiom` reification. A reification names the assertion it
  // annotates through `owl:annotatedSource`, `owl:annotatedProperty` and
  // `owl:annotatedTarget`, and can only attach to an assertion that already
  // exists when reifications are indexed. Reconstructing the assertion later,
  // while sweeping up unconsumed triples, is too late - the reification has
  // already failed to find it, and its own annotations go with it.
  //
  // The sets that decide whether an IRI-valued triple qualifies are captured
  // before the scan, so declaring one property cannot change the verdict for a
  // later one and the outcome does not depend on the order triples arrive in.
  #declareUndeclaredAnnotationProperties() {
    if (this.#configuration.parsingMode !== "compatible") {
      return;
    }

    const subjectIris = new Set([
      ...this.#classIris,
      ...this.#annotationPropertyIris,
      ...this.#dataPropertyIris,
      ...this.#objectPropertyIris,
    ]);
    const annotationCarriers = new Set();
    for (const quad of this.#read.indexedQuads({
      typeValues: [OWL_VOCABULARY.Ontology, ...REIFICATION_TYPE_VALUES],
      replay: true,
    })) {
      this.#execution.checkEach();
      if (
        quad.object.value === OWL_VOCABULARY.Ontology ||
        (quad.subject.termType === "BlankNode" &&
          REIFICATION_TYPE_VALUES.includes(quad.object.value))
      ) {
        annotationCarriers.add(this.#termIndexKey(quad.subject));
      }
    }
    const recovered = new Set();

    const isCandidatePredicate = (iri) =>
      !this.#annotationPropertyIris.has(iri) &&
      !this.#dataPropertyIris.has(iri) &&
      !this.#objectPropertyIris.has(iri) &&
      !this.#javaRangeEvidence?.existentials?.has(iri) &&
      !this.#javaRangeEvidence?.properties.has(iri) &&
      !this.#javaRangeEvidence?.objects.has(iri) &&
      !iri.startsWith(RDF_NAMESPACE) &&
      !iri.startsWith(RDFS_NAMESPACE) &&
      !iri.startsWith(OWL_NAMESPACE);
    for (const quad of this.#read.indexedQuads({
      predicateFilter: isCandidatePredicate,
      replay: true,
    })) {
      this.#execution.checkEach();
      const iri = quad.predicate.value;
      if (recovered.has(iri)) continue;
      if (
        !this.#isRecoverableAnnotation(quad, subjectIris, annotationCarriers)
      ) {
        // The Java assertion fallback already reads a resource annotation
        // here. Its domain may be recovered without declaring the predicate
        // to be an annotation property for other logical uses.
        if (
          this.#configuration.loadAnnotationAxioms &&
          quad.object.termType === "NamedNode" &&
          this.#hasJavaRangeEvidence(quad.subject)
        )
          (this.#javaRangeEvidence.annotationDomains ??= new Set()).add(iri);
        continue;
      }
      recovered.add(iri);
      this.#annotationPropertyIris.add(iri);

      if (this.#configuration.collectWarnings)
        warnUndeclaredAnnotation(this.#diagnostics, iri);
    }
  }

  // `x rdf:type rdfs:Class` says the subject is a class, but says it in the
  // RDFS vocabulary that OWL 1 admitted and OWL 2 replaced with `owl:Class`. It
  // matches no declaration pattern in OWL 2 Mapping to RDF Graphs, so a
  // document relying on it is not OWL 2 DL and strict mode leaves it alone.
  //
  // Compatible mode recovers it, because dropping it discards the vocabulary
  // rather than repairing it: `dcmitype.rdf` types all twelve of its classes
  // this way and declares no `owl:Class` at all. Unlike the bare `rdf:Property`
  // case below there is nothing to infer - a class is a class - so no evidence
  // is required and none is consulted.
  #declareRdfsClasses() {
    if (this.#configuration.parsingMode !== "compatible") {
      return;
    }

    for (const quad of this.#read.indexedQuads({
      typeValues: [RDFS_VOCABULARY.Class],
      replay: true,
    })) {
      this.#execution.checkEach();
      if (
        quad.subject.termType !== "NamedNode" ||
        quad.object.termType !== "NamedNode"
      )
        continue;
      const iri = quad.subject.value;
      // A datatype is not re-read as a class, and an existing declaration
      // already says what this triple says.
      if (this.#classIris.has(iri) || this.#datatypeIris.has(iri)) {
        continue;
      }
      this.#classIris.add(iri);
      this.#transaction.addAxiom(
        this.#dataFactory.getOWLDeclarationAxiom(
          this.#dataFactory.getOWLClass(this.#iri.create(iri)),
        ),
      );
      this.#consume(quad);

      if (this.#configuration.collectWarnings)
        warnRecoveredClass(this.#diagnostics, iri);
    }
  }

  // A bare `rdf:Property` is not an OWL property: OWL 2 requires every property
  // to be declared object, data or annotation, and `x rdf:type rdf:Property`
  // matches no declaration pattern in OWL 2 Mapping to RDF Graphs. A document
  // relying on it is therefore not OWL 2 DL, and strict mode leaves the triple
  // unreconstructed as it should.
  //
  // Real vocabularies rely on it heavily - `doap.rdf` declares all 43 of its
  // properties this way and no OWL property at all - so emitting nothing would
  // discard the entire vocabulary. Compatible mode recovers, taking the category
  // from the same evidence ADR 0005 uses for punning: a literal range means a
  // data property, a class range an object property. The normative profile
  // declares the recovered category and leaves properties without range
  // evidence alone. The Java profile recovers roles without declarations,
  // using the annotation role when there is no range evidence.
  #declareUntypedProperties() {
    if (this.#configuration.parsingMode !== "compatible") {
      return;
    }
    const { recoversRdfPropertyRolesWithoutDeclarations } =
      this.#rdfReconstructionPolicy;
    const index = this.#propertyEvidenceIndex();
    const alreadyTyped = (iri) =>
      this.#objectPropertyIris.has(iri) ||
      this.#dataPropertyIris.has(iri) ||
      this.#annotationPropertyIris.has(iri);

    for (const quad of this.#read.indexedQuads({
      typeValues: recoversRdfPropertyRolesWithoutDeclarations
        ? [RDF_VOCABULARY.Property, LEGACY_RDFS_PROPERTY]
        : [RDF_VOCABULARY.Property],
      replay: true,
    })) {
      this.#execution.checkEach();
      if (
        quad.subject.termType !== "NamedNode" ||
        quad.object.termType !== "NamedNode"
      )
        continue;
      const malformedPropertyType = quad.object.value === LEGACY_RDFS_PROPERTY;
      const iri = quad.subject.value;
      if (alreadyTyped(iri)) {
        continue;
      }
      const category = this.#categoryFromRanges(iri, index);
      if (!category) {
        const evidence = index.NamedNode.get(iri);
        if (
          recoversRdfPropertyRolesWithoutDeclarations &&
          !malformedPropertyType &&
          !evidence?.objectOnlyCharacteristic &&
          !evidence?.usedAsRestrictionProperty
        ) {
          this.#annotationPropertyIris.add(iri);
        }
        continue;
      }

      if (category === "data") {
        if (!this.#javaRangeEvidence?.properties.has(iri))
          this.#dataPropertyIris.add(iri);
      } else {
        if (!this.#javaRangeEvidence?.objects.has(iri))
          this.#objectPropertyIris.add(iri);
      }
      if (!recoversRdfPropertyRolesWithoutDeclarations) {
        const propertyIri = this.#iri.create(iri);
        const property =
          category === "data"
            ? this.#dataFactory.getOWLDataProperty(propertyIri)
            : this.#dataFactory.getOWLObjectProperty(propertyIri);
        this.#transaction.addAxiom(
          this.#dataFactory.getOWLDeclarationAxiom(property),
        );
      }

      if (this.#configuration.collectWarnings)
        warnRecoveredProperty(
          this.#diagnostics,
          iri,
          category,
          malformedPropertyType,
        );
    }
  }

  #consumeRedundantOwl1Types() {
    const rdfsClassSubjects = new Set([
      OWL_VOCABULARY.Class,
      OWL_VOCABULARY.DataRange,
      OWL_VOCABULARY.Restriction,
      RDFS_VOCABULARY.Datatype,
    ]);
    const rdfPropertySubjects = new Set([
      OWL_VOCABULARY.AnnotationProperty,
      OWL_VOCABULARY.AsymmetricProperty,
      OWL_VOCABULARY.DatatypeProperty,
      OWL_VOCABULARY.FunctionalProperty,
      OWL_VOCABULARY.InverseFunctionalProperty,
      OWL_VOCABULARY.IrreflexiveProperty,
      OWL_VOCABULARY.ObjectProperty,
      OWL_VOCABULARY.OntologyProperty,
      OWL_VOCABULARY.ReflexiveProperty,
      OWL_VOCABULARY.SymmetricProperty,
      OWL_VOCABULARY.TransitiveProperty,
    ]);
    for (const currentQuad of this.#read.indexedQuads({
      typeValues: REDUNDANT_OWL1_TYPE_VALUES,
    })) {
      this.#execution.checkEach();
      if (currentQuad.object.termType !== "NamedNode") continue;
      const object = currentQuad.object.value;
      if (
        this.#configuration.parsingMode === "preserve" &&
        [RDFS_VOCABULARY.Class, RDF_VOCABULARY.Property].includes(object)
      )
        continue; // The authored statement still owns its annotations.
      const subjectTypes = this.#outgoing(
        currentQuad.subject,
        RDF_VOCABULARY.type,
      )
        .filter(({ object: type }) => {
          this.#execution.checkEach();
          return type.termType === "NamedNode";
        })
        .map(({ object: type }) => type.value);
      if (
        (object === RDFS_VOCABULARY.Class &&
          [...rdfsClassSubjects].some((type) => subjectTypes.includes(type))) ||
        (object === RDF_VOCABULARY.Property &&
          [...rdfPropertySubjects].some((type) =>
            subjectTypes.includes(type),
          )) ||
        (object === RDF_VOCABULARY.List &&
          ((this.#retainsJavaLiteralRdfType() &&
            this.#isRdfAxiomNode(currentQuad.subject)) ||
            (this.#outgoing(currentQuad.subject, RDF_VOCABULARY.first)
              .length === 1 &&
              this.#outgoing(currentQuad.subject, RDF_VOCABULARY.rest)
                .length === 1)))
      ) {
        this.#consume(currentQuad);
      }
    }
  }

  async #readOntologyHeader(includeAnnotations = true) {
    if (this.#configuration.parsingMode === "compatible") {
      // Java's imports handler processes every owl:imports statement. Header
      // selection determines ontology identity, never which imports are fetched.
      // Use the same discovery pass and manager policy/budgets as ordinary imports.
      for (const quad of this.#read.indexedQuads({
        predicates: [OWL_VOCABULARY.imports],
        interval: 1,
      })) {
        if (!quad) {
          const yielded = this.#execution.cooperate();
          if (yielded) await yielded;
        } else if (quad.object.termType === "NamedNode") {
          this.#transaction.addImportsDeclaration(
            this.#dataFactory.getOWLImportsDeclaration(
              this.#iri.create(quad.object.value),
            ),
          );
          this.#consume(quad);
        }
      }
    }
    const allOntologyTypeQuads = [];
    for (const currentQuad of this.#read.indexedQuads({
      typeValues: [OWL_VOCABULARY.Ontology],
      replay: true,
    })) {
      if (currentQuad.object.termType === "NamedNode")
        allOntologyTypeQuads.push(currentQuad);
    }
    if (allOntologyTypeQuads.length === 0) return;
    const ontologyNodeKeys = new Set(
      allOntologyTypeQuads.map(({ subject }) => this.#termIndexKey(subject)),
    );
    this.#headerState =
      ontologyNodeKeys.size === 1
        ? RDFOntologyHeaderStatus.PARSED_ONE_HEADER
        : RDFOntologyHeaderStatus.PARSED_MULTIPLE_HEADERS;
    const referencedOntologyNodeKeys = new Set();
    // OWL 2 RDF mapping Table 4 excludes references through owl:OntologyProperty,
    // not arbitrary annotation properties. Keep the legacy OWL 1 versioning
    // properties and explicit ontology-property declarations in this category.
    for (const currentQuad of this.#read.indexedQuads({
      predicates: this.#ontologyHeaderReferencePropertyIris,
    })) {
      if (
        !ontologyNodeKeys.has(this.#termIndexKey(currentQuad.subject)) ||
        !ontologyNodeKeys.has(this.#termIndexKey(currentQuad.object))
      ) {
        continue;
      }
      referencedOntologyNodeKeys.add(this.#termIndexKey(currentQuad.object));
    }
    const ontologyTypeQuads = allOntologyTypeQuads.filter(
      ({ subject }) =>
        !referencedOntologyNodeKeys.has(this.#termIndexKey(subject)),
    );
    if (ontologyTypeQuads.length > 1) {
      this.#execution.check();
      // OWL 2 expects a document to carry one ontology header, so strict mode
      // rejects the graph. Real vocabularies violate this: protege-dc.owl
      // declares both itself and the Dublin Core elements vocabulary, and
      // prov.owl merges fifteen PROV modules into a single document.
      //
      // Compatible mode selects one deterministically, preferring the header
      // whose IRI is the document's own. That is the ontology the document *is*,
      // as opposed to one it merely describes, and it is the choice the pinned
      // oracle makes for protege-dc.owl.
      //
      // Where no header is the document, there is no fact about which ontology
      // the document is, so the rule only has to be a function of the ontology.
      // Document order is not one: RDF is an unordered graph, so the same
      // ontology may serialise its type triples in any order and a
      // first-declared rule would answer differently for identical input.
      //
      // The shortest IRI wins instead, because authors name the core vocabulary
      // most briefly and extend it with suffixes for modules - `prov#` against
      // `prov-dictionary#`. Code-point comparison breaks ties; `localeCompare`
      // weights `#` and `-` as punctuation and would reverse that very case.
      // The oracle's own pick for prov.owl is not derivable from any rule and is
      // recorded as a governed difference rather than reproduced.
      if (this.#configuration.parsingMode !== "compatible") {
        throw new OWLSyntaxError(
          "An RDF graph cannot identify more than one OWL ontology header",
          { observed: ontologyTypeQuads.length },
        );
      }
      const shortestThenCodePoint = ({ subject: left }, { subject: right }) =>
        compareHeaders(left, right);
      const matchingHeader = (iri) =>
        iri === undefined
          ? undefined
          : ontologyTypeQuads.find(
              ({ subject }) =>
                subject.termType === "NamedNode" && subject.value === iri,
            );
      const selected =
        matchingHeader(this.#ontologyHeaderIRI) ??
        matchingHeader(this.#retrievalIRI) ??
        [...ontologyTypeQuads].sort(shortestThenCodePoint)[0];
      if (this.#configuration.collectWarnings) {
        this.#diagnostics.push({
          // Every candidate is named so the discarded ones stay visible rather
          // than being silently dropped.
          candidateOntologyIRIs: ontologyTypeQuads.map(
            ({ subject }) => subject.value,
          ),
          code: "RDF_MULTIPLE_ONTOLOGY_HEADERS",
          message:
            "The RDF graph declared more than one OWL ontology header and one was selected",
          observed: ontologyTypeQuads.length,
          selectedOntologyIRI: selected.subject.value,
          severity: "warning",
        });
      }
      for (const quad of ontologyTypeQuads) {
        if (quad !== selected) {
          this.#consume(quad);
        }
      }
      ontologyTypeQuads.length = 0;
      ontologyTypeQuads.push(selected);
    }
    if (ontologyTypeQuads.length === 0) {
      return;
    }

    const ontologyTypeQuad = ontologyTypeQuads[0];
    const ontologyNode = ontologyTypeQuad.subject;
    this.#consume(ontologyTypeQuad);
    for (const referencedTypeQuad of allOntologyTypeQuads) {
      if (
        referencedOntologyNodeKeys.has(
          this.#termIndexKey(referencedTypeQuad.subject),
        )
      ) {
        this.#consume(referencedTypeQuad);
      }
    }
    const ontologyIRI =
      ontologyNode.termType === "NamedNode"
        ? this.#iri.create(ontologyNode.value)
        : undefined;
    let versionQuads = this.#outgoing(ontologyNode, OWL_VOCABULARY.versionIRI);
    const retainsLiteralVersionAsAnnotation =
      this.#configuration.parsingMode === "compatible" &&
      this.#rdfReconstructionPolicy.retainsLiteralVersionAsAnnotation;
    if (retainsLiteralVersionAsAnnotation) {
      versionQuads = versionQuads.filter(
        ({ object }) => object.termType !== "Literal",
      );
    }
    if (versionQuads.length > 1) {
      throw new OWLSyntaxError("An ontology header has multiple version IRIs", {
        observed: versionQuads.length,
      });
    }
    let versionIRI;
    if (versionQuads.length === 1) {
      if (!ontologyIRI) {
        throw new OWLSyntaxError(
          "An anonymous ontology cannot declare a version IRI",
        );
      }
      versionIRI = this.#iri.create(
        requireNamedNode(
          versionQuads[0].object,
          "owl:versionIRI requires an IRI object",
          { predicate: OWL_VOCABULARY.versionIRI },
        ).value,
      );
      this.#consume(versionQuads[0]);
    }
    this.#transaction.setOntologyID(
      !ontologyIRI && this.#ontologyID
        ? this.#ontologyID
        : this.#dataFactory.getOWLOntologyID(ontologyIRI, versionIRI),
    );

    const importQuads = this.#outgoing(ontologyNode, OWL_VOCABULARY.imports);
    for (const currentQuad of importQuads) {
      const imported = requireNamedNode(
        currentQuad.object,
        "owl:imports requires an IRI object",
        { predicate: OWL_VOCABULARY.imports },
      );
      this.#transaction.addImportsDeclaration(
        this.#dataFactory.getOWLImportsDeclaration(
          this.#iri.create(imported.value),
        ),
      );
      this.#consume(currentQuad);
    }

    const headerQuads = this.#outgoing(ontologyNode);
    const javaRdfHeaderImports =
      this.#configuration.parsingMode === "compatible" &&
      this.#rdfReconstructionPolicy
        .filtersJavaRdfOntologyIdentityByAnnotations &&
      allOntologyTypeQuads.length === 1 &&
      ontologyIRI &&
      headerQuads.some(
        ({ predicate, object }) =>
          this.#annotationPropertyIris.has(predicate.value) &&
          object.termType === "NamedNode" &&
          object.value === ontologyIRI.value,
      )
        ? this.#javaRdfHeaderImports(ontologyNode, importQuads)
        : undefined;
    this.#defersJavaRdfOntologyId = Boolean(javaRdfHeaderImports);
    if (!includeAnnotations) return;
    const axiomOwner =
      this.#retainsJavaLiteralRdfType() && this.#isRdfAxiomNode(ontologyNode);
    if (axiomOwner) this.#javaAxiomHeader = this.#termIndexKey(ontologyNode);
    for (const currentQuad of headerQuads) {
      if (this.#isConsumed(currentQuad)) continue;
      if (axiomOwner) continue;
      const literalVersion =
        retainsLiteralVersionAsAnnotation &&
        currentQuad.predicate.value === OWL_VOCABULARY.versionIRI &&
        currentQuad.object.termType === "Literal";
      const literalTypeRole = this.#javaLiteralRdfTypeRole(currentQuad, true);
      // Class membership, structural markers and axiom-owned literals are
      // handled by their respective consumers, even on the selected header.
      if (
        this.#isJavaRdfTypeProperty(currentQuad.predicate) &&
        literalTypeRole !== "annotation"
      )
        continue;
      const literalType = literalTypeRole === "annotation";
      // Resource annotations belong to the selected ontology even when
      // a literal on the same predicate is a streamed data assertion.
      const streamedHeader =
        currentQuad.object.termType !== "Literal" &&
        this.#javaRangeEvidence?.existentials?.has(
          currentQuad.predicate.value,
        ) &&
        !this.#javaAssertionObjectPropertyIris?.has(
          currentQuad.predicate.value,
        );
      const javaLiteralAnnotation =
        this.#retainsJavaLiteralRdfType() &&
        currentQuad.object.termType === "Literal" &&
        (BUILT_IN_ANNOTATION_PROPERTIES.has(currentQuad.predicate.value) ||
          this.#knownRoles
            .get(OWL_VOCABULARY.AnnotationProperty)
            .has(currentQuad.predicate.value));
      if (
        !literalVersion &&
        !literalType &&
        !streamedHeader &&
        !javaLiteralAnnotation &&
        !this.#annotationPropertyIris.has(currentQuad.predicate.value)
      ) {
        continue;
      }
      const annotation = await this.#annotationFromQuad(
        currentQuad,
        0,
        literalType || javaLiteralAnnotation || streamedHeader
          ? {
              ontologyAnnotation: true,
              javaHeaderType: literalType,
              propertyOverride: this.#dataFactory.getOWLAnnotationProperty(
                this.#iri.create(currentQuad.predicate.value),
              ),
            }
          : this.#javaRdfTypeHasAnnotationRole
            ? { ontologyAnnotation: true }
            : undefined,
      );
      if (annotation) {
        // Literal type and version handlers only visit the matching key.
        // Ordinary header annotations visit every child of this source.
        if (!literalType && !literalVersion)
          this.#javaAnnotationSources?.add(this.#termIndexKey(ontologyNode));
        this.#transaction.addAnnotation(annotation);
      }
    }
    if (javaRdfHeaderImports)
      await this.#setJavaRdfOntologyIdentity(headerQuads, javaRdfHeaderImports);
    {
      const yielded = this.#execution.cooperate();
      if (yielded) await yielded;
    }
  }

  #isRdfAxiomNode(subject) {
    const key = this.#termIndexKey(subject);
    if (!this.#rdfAxiomNodeStatus.has(key)) {
      this.#rdfAxiomNodeStatus.set(
        key,
        this.#outgoing(subject, RDF_VOCABULARY.type).some(
          ({ object }) =>
            object.termType === "NamedNode" &&
            RDF_AXIOM_NODE_TYPES.has(object.value),
        ),
      );
    }
    return this.#rdfAxiomNodeStatus.get(key);
  }

  #javaLiteralRdfTypeRole({ predicate, object, subject }, header = false) {
    if (
      !this.#isJavaRdfTypeProperty(predicate) ||
      object.termType !== "Literal"
    )
      return undefined;
    if (
      this.#javaLiteralRdfTypeHasDataRole &&
      !(header && this.#javaRdfTypeHasAnnotationRole)
    )
      return "data";
    if (!this.#isRdfAxiomNode(subject)) return "annotation";
    return this.#javaRdfTypeHasAnnotationRole ? "axiom-annotation" : "unparsed";
  }

  #retainsJavaLiteralRdfType() {
    return (
      this.#configuration.parsingMode === "compatible" &&
      this.#rdfReconstructionPolicy.retainsLiteralTypeAsAnnotation
    );
  }

  #isJavaRdfTypeProperty(term) {
    return (
      term.termType === "NamedNode" &&
      term.value === RDF_VOCABULARY.type &&
      this.#retainsJavaLiteralRdfType()
    );
  }

  #isJavaRdfTypeDatatype(term) {
    if (term.termType === "BlankNode") return this.#isDataRangeTerm(term);
    return (
      term.termType === "NamedNode" &&
      (JAVA_RDF_DATATYPES.has(term.value) ||
        this.#knownRoles.get(RDFS_VOCABULARY.Datatype).has(term.value))
    );
  }

  #javaTypeDataRange(term) {
    if (term.termType === "BlankNode")
      return (
        this.#categoryForRange(
          term,
          this.#propertyEvidenceIndex(),
          RDF_VOCABULARY.type,
        ) === "data"
      );
    return this.#javaTypeDataRanges?.has(term.value);
  }

  // Keep the Java consumer's streaming decisions separate from the final
  // graph used to reconstruct complete restrictions and related ranges.
  #resolveJavaRdfTypeRoles(inferredObjects) {
    const { type } = RDF_VOCABULARY;
    this.#javaRdfTypeHasAnnotationRole = this.#knownRoles
      .get(OWL_VOCABULARY.AnnotationProperty)
      .has(type);
    const localRestrictions = this.#javaRangeEvidence?.localRestrictions;
    const rangeLinks =
      this.#javaRangeEvidence?.linkedRanges?.size ||
      this.#javaRangeEvidence?.propertyLinks;
    if (this.#javaRdfTypeHasAnnotationRole) {
      if (localRestrictions || rangeLinks)
        this.#replayJavaTypeLinks(rangeLinks, true);
      return;
    }
    const evidence = this.#propertyEvidenceIndex().NamedNode.get(type);
    const objectDeclared =
      this.#knownRoles.get(OWL_VOCABULARY.ObjectProperty).has(type) ||
      inferredObjects.has(type);
    const hasObjectRole = objectDeclared || evidence?.objectOnlyCharacteristic;
    const ranges = evidence?.ranges ?? [];
    const dataDeclared = this.#knownRoles
      .get(OWL_VOCABULARY.DatatypeProperty)
      .has(type);
    // A direct datatype can type earlier unknown siblings only without
    // competing class evidence. On mixed ranges an unknown inherits the
    // role already established at its position, with class taking priority.
    let direct = this.#javaRangeEvidence?.directType;
    for (const range of ranges) {
      this.#execution.checkEach();
      if (this.#javaClassRange(range)) {
        direct = false;
        break;
      }
      direct ||= this.#javaDirectDataRange(range);
    }
    let seenData = false,
      seenClass = false;
    for (const range of ranges) {
      this.#execution.checkEach();
      if (range.termType === "BlankNode") {
        if (this.#javaTypeDataRange(range)) seenData = true;
        else if (this.#javaClassRange(range)) seenClass = true;
        continue;
      }
      const classRange = this.#javaClassRange(range);
      const data = classRange
        ? this.#javaDirectDataRange(range) &&
          (dataDeclared || (seenData && !hasObjectRole))
        : direct ||
          (seenData && !seenClass) ||
          this.#javaNamedRangeRole(range, type) === "data";
      if (data) {
        (this.#javaTypeDataRanges ??= new Set()).add(range.value);
        seenData = true;
      } else if (classRange) seenClass = true;
    }
    this.#javaLiteralRdfTypeHasDataRole = dataDeclared || seenData;
    const replayLinks = evidence?.related.length || rangeLinks;
    const inferExistential =
      localRestrictions ||
      replayLinks ||
      (!this.#javaLiteralRdfTypeHasDataRole &&
        evidence?.usedAsRestrictionProperty);
    if (!replayLinks && !inferExistential) return;
    this.#replayJavaTypeLinks(replayLinks, inferExistential, objectDeclared);
  }

  #replayJavaTypeLinks(replayLinks, inferExistential, objectDeclared) {
    const { type } = RDF_VOCABULARY;
    const predicates = [];
    const typeValues = [];
    if (replayLinks) {
      predicates.push(RDFS_VOCABULARY.subPropertyOf, OWL_VOCABULARY.inverseOf);
      typeValues.push(
        OWL_VOCABULARY.AnnotationProperty,
        OWL_VOCABULARY.OntologyProperty,
        OWL_VOCABULARY.DatatypeProperty,
        OWL_VOCABULARY.ObjectProperty,
        ...OBJECT_ONLY_CHARACTERISTICS,
      );
    }
    if (inferExistential) {
      predicates.push(
        OWL_VOCABULARY.onProperty,
        OWL_VOCABULARY.onDataRange,
        OWL_VOCABULARY.someValuesFrom,
        OWL_VOCABULARY.equivalentClass,
        RDFS_VOCABULARY.range,
      );
      typeValues.push(RDFS_VOCABULARY.Datatype, OWL_VOCABULARY.DataRange);
    }
    const imported = this.#javaImportedSignature?.(() =>
      this.#execution.checkEach(),
    );
    if (imported) predicates.push(OWL_VOCABULARY.imports);
    const annotations = new Set(BUILT_IN_ANNOTATION_PROPERTIES);
    const datatypes = new Set(JAVA_RDF_DATATYPES);
    const blankDatatypes = new Set();
    const objects = new Set(BUILT_IN_OBJECT_PROPERTIES);
    const data = new Set(BUILT_IN_DATA_PROPERTIES);
    const restrictions = new Map();
    const linked = new Set();
    for (const { subject, predicate, object } of this.#read.sourceQuads({
      predicates,
      typeValues,
    })) {
      this.#execution.checkEach();
      if (predicate.value === type && object.termType === "NamedNode") {
        if (
          object.value === RDFS_VOCABULARY.Datatype ||
          object.value === OWL_VOCABULARY.DataRange
        ) {
          if (subject.termType === "NamedNode") datatypes.add(subject.value);
          else if (subject.termType === "BlankNode")
            blankDatatypes.add(this.#termIndexKey(subject));
        } else if (subject.termType === "NamedNode") {
          if (
            object.value === OWL_VOCABULARY.AnnotationProperty ||
            object.value === OWL_VOCABULARY.OntologyProperty
          )
            annotations.add(subject.value);
          else if (object.value === OWL_VOCABULARY.DatatypeProperty)
            data.add(subject.value);
          else objects.add(subject.value);
        }
      } else if (
        (predicate.value === OWL_VOCABULARY.equivalentClass ||
          predicate.value === RDFS_VOCABULARY.range) &&
        subject.termType === "NamedNode" &&
        object.termType === "NamedNode"
      ) {
        // The range and equivalence handlers infer a datatype before a
        // following existential. Final range classification is separate.
        if (datatypes.has(object.value)) datatypes.add(subject.value);
        else if (datatypes.has(subject.value)) datatypes.add(object.value);
      } else if (predicate.value === OWL_VOCABULARY.onDataRange) {
        // TPOnDataRangeHandler establishes the datatype at this position.
        if (object.termType === "NamedNode") datatypes.add(object.value);
        else if (object.termType === "BlankNode")
          blankDatatypes.add(this.#termIndexKey(object));
      } else if (
        predicate.value === OWL_VOCABULARY.imports &&
        object.termType === "NamedNode"
      ) {
        // Compatible import discovery registers IRI-valued imports on all
        // subjects, including documents without an explicit ontology header.
        for (const { kind, iri } of imported(object.value)) {
          this.#execution.checkEach();
          if (kind === OWLObjectKind.DATATYPE) datatypes.add(iri.value);
          else if (kind === OWLObjectKind.ANNOTATION_PROPERTY)
            annotations.add(iri.value);
          else if (kind === OWLObjectKind.DATA_PROPERTY) data.add(iri.value);
          else if (kind === OWLObjectKind.OBJECT_PROPERTY)
            objects.add(iri.value);
        }
      } else if (
        predicate.value === OWL_VOCABULARY.inverseOf &&
        SUBJECT_TERM_TYPES.has(object.termType)
      ) {
        if (subject.termType === "NamedNode") objects.add(subject.value);
        if (object.termType === "NamedNode") objects.add(object.value);
      } else if (
        predicate.value === RDFS_VOCABULARY.subPropertyOf &&
        subject.termType === "NamedNode" &&
        object.termType === "NamedNode"
      ) {
        if (subject.value === type) linked.add(object.value);
        if (object.value === type) linked.add(subject.value);
        // The Java streaming handler consults the superproperty first.
        // A data superproperty blocks further inference at this link,
        // while an object superproperty supplies its role to the subject.
        if (objects.has(object.value)) {
          objects.add(subject.value);
          (this.#javaRangeEvidence.objectUses ??= new Set()).add(subject.value);
        } else if (!data.has(object.value)) {
          if (annotations.has(object.value)) annotations.add(subject.value);
          else if (objects.has(subject.value)) {
            objects.add(object.value);
            (this.#javaRangeEvidence.objectUses ??= new Set()).add(
              object.value,
            );
          } else if (data.has(subject.value)) {
            data.add(object.value);
            // A later link can propagate an existing existential. Do not
            // replay older links retroactively from a final graph snapshot.
            if (this.#javaRangeEvidence.existentials?.has(subject.value))
              this.#javaRangeEvidence.existentials.add(object.value);
          } else if (annotations.has(subject.value))
            annotations.add(object.value);
        }
      } else if (
        predicate.value === OWL_VOCABULARY.onProperty &&
        SUBJECT_TERM_TYPES.has(object.termType)
      ) {
        // The streaming restriction slot holds only its most recent resource.
        const key = this.#termIndexKey(subject);
        if (object.termType === "NamedNode")
          restrictions.set(key, object.value);
        else restrictions.delete(key);
      } else if (
        predicate.value === OWL_VOCABULARY.someValuesFrom &&
        restrictions.has(this.#termIndexKey(subject)) &&
        ((object.termType === "NamedNode" && datatypes.has(object.value)) ||
          (object.termType === "BlankNode" &&
            blankDatatypes.has(this.#termIndexKey(object))))
      ) {
        const iri = restrictions.get(this.#termIndexKey(subject));
        data.add(iri);
        if (iri === type) {
          if (!this.#javaRdfTypeHasAnnotationRole)
            this.#javaLiteralRdfTypeHasDataRole = true;
        }
        (this.#javaRangeEvidence.existentials ??= new Set()).add(iri);
      }
    }
    // A subproperty may already have supplied an object role before the
    // competing data declaration. Keep that role only on the linked range.
    for (const iri of this.#javaRangeEvidence?.linkedRanges ?? []) {
      this.#execution.checkEach();
      if (objects.has(iri)) this.#javaRangeEvidence.resolvedObjects.add(iri);
      else this.#javaRangeEvidence.linkedRanges.delete(iri);
    }
    if (this.#javaRdfTypeHasAnnotationRole) return;
    if (annotations.has(type)) {
      // An inferred annotation role owns header values. When Java also
      // retains an authored logical role, it still uses that role for
      // ordinary assertions and ranges in the annotation-enabled pass.
      this.#javaRdfTypeHasAnnotationRole = true;
      if (this.#configuration.loadAnnotationAxioms) {
        if (this.#knownRoles.get(OWL_VOCABULARY.DatatypeProperty).has(type))
          this.#javaRdfTypeLogicalRange = "data";
        else if (objectDeclared) this.#javaRdfTypeLogicalRange = "object";
      }
      this.#javaLiteralRdfTypeHasDataRole =
        this.#javaRdfTypeLogicalRange === "data";
    }
    if (linked.size) {
      // Ranges supply endpoint roles at final dispatch, never retroactively
      // during streaming propagation across earlier subproperty links.
      const index = this.#propertyEvidenceIndex();
      linked.add(type);
      const namedRanges = new Map();
      let hasLogicalEndpoint = false;
      for (const iri of linked) {
        this.#execution.checkEach();
        const { ranges } = index.NamedNode.get(iri);
        for (const range of ranges) {
          this.#execution.checkEach();
          if (annotations.has(iri) && range.termType === "NamedNode") continue;
          let role;
          if (range.termType === "BlankNode")
            role = this.#categoryForRange(range, index, iri);
          else if (iri === type)
            role = this.#javaTypeDataRange(range) ? "data" : "object";
          else {
            // Record the choice for this exact range. A later range may
            // inherit a new role, but unrelated restriction fillers cannot.
            role = this.#javaNamedRangeRole(range, iri, {
              object: objects.has(iri),
              data: data.has(iri),
            });
            if (!namedRanges.has(iri)) namedRanges.set(iri, new Map());
            namedRanges.get(iri).set(range.value, role);
          }
          if (role === "data") data.add(iri);
          else if (role === "object") objects.add(iri);
        }
        if (objects.has(iri) || data.has(iri)) hasLogicalEndpoint = true;
      }
      if (hasLogicalEndpoint)
        this.#javaTypeLinkRoles = { object: objects, data, namedRanges };
    }
  }

  #javaRdfHeaderImports(ontologyNode, imports) {
    const imported = new Map(
      imports.map(({ object }) => [object.value, object]),
    );
    imported.delete(ontologyNode.value);
    // A single candidate is assigned before the native annotation filter.
    if (imported.size === 0) return undefined;
    const headerKey = this.#termIndexKey(ontologyNode);
    // The released consumer also creates candidates from other imports statements.
    // This recovery applies to the sole declared header's own import starts.
    for (const { subject } of this.#read.indexedQuads({
      predicates: [OWL_VOCABULARY.imports],
    })) {
      if (this.#termIndexKey(subject) !== headerKey) return undefined;
    }
    return imported;
  }

  async #setJavaRdfOntologyIdentity(headerQuads, imported) {
    const annotationIRIs = new Set();
    const isResourceAnnotation = ({ predicate, object }) =>
      this.#annotationPropertyIris.has(predicate.value) &&
      object.termType === "NamedNode";
    for (const quad of headerQuads) {
      if (isResourceAnnotation(quad)) annotationIRIs.add(quad.object.value);
    }
    // The native imports handler marks both ends as ontology resources.
    for (const term of imported.values()) {
      for (const quad of this.#outgoing(term)) {
        if (this.#isConsumed(quad) || !isResourceAnnotation(quad)) continue;
        annotationIRIs.add(quad.object.value);
        const annotation = await this.#annotationFromQuad(quad, 0);
        if (annotation) this.#transaction.addAnnotation(annotation);
      }
    }
    const candidates = [];
    for (const [iri, term] of imported) {
      if (annotationIRIs.has(iri)) continue;
      const versions = this.#outgoing(term, OWL_VOCABULARY.versionIRI);
      if (
        versions.length > 1 ||
        (versions[0] && versions[0].object.termType !== "NamedNode")
      )
        return;
      candidates.push(
        this.#dataFactory.getOWLOntologyID(
          this.#iri.create(iri),
          versions[0] ? this.#iri.create(versions[0].object.value) : undefined,
        ),
      );
    }
    this.#javaRdfOntologyIdCandidates = Object.freeze(candidates);
    if (candidates.length <= 1) {
      this.#transaction.setOntologyID(
        candidates[0] ?? this.#dataFactory.getOWLOntologyID(),
      );
    }
  }

  javaRdfOntologyIdCandidates() {
    return this.#javaRdfOntologyIdCandidates;
  }

  defersJavaRdfOntologyId() {
    return this.#defersJavaRdfOntologyId;
  }

  #reificationTargets(canonicalPredicate = (value) => value, compact = false) {
    const subclassTargetsBySource = new Map();
    const assertedSourcesByTarget = new Map();
    const cooperate = compact ? () => this.#execution.cooperate() : undefined;
    const outgoing = compact
      ? this.#read.orderedOutgoing
      : (term, predicate) => this.#outgoing(term, predicate);
    // Both readers make the same ordered selections. Only the private Java
    // reader supplies pending turns and asynchronous authored preparation.
    const interpreter = this;
    function* incoming(target) {
      const key = interpreter.#termIndexKey(target);
      let sources = assertedSourcesByTarget.get(key);
      if (!sources) {
        sources = { byPredicate: new Map(), count: 0 };
        // An object-only match selects the incoming-edge index on compact graphs.
        // Keep the predicate in the index so multiple reader kinds can share it.
        const dataset = interpreter.#dataset;
        const ordered =
          compact && isCompactRdfGraph(dataset)
            ? dataset.matchingStatementsJava(
                undefined,
                target,
                interpreter.#execution,
              )
            : dataset.match(null, null, target, null);
        const matches = ordered instanceof Promise ? yield ordered : ordered;
        for (const quad of matches) {
          if (cooperate) {
            const turn = cooperate();
            if (turn) yield turn;
          } else interpreter.#execution.checkEach();
          const predicate = canonicalPredicate(quad.predicate.value);
          sources.count++;
          let byPredicate = sources.byPredicate.get(predicate);
          if (!byPredicate)
            sources.byPredicate.set(predicate, (byPredicate = new Set()));
          byPredicate.add(interpreter.#termIndexKey(quad.subject));
        }
        assertedSourcesByTarget.set(key, sources);
      }
      return sources;
    }
    function* isAsserted(source, predicate, target) {
      const sources = yield* incoming(target);
      return (
        sources.byPredicate
          .get(predicate.value)
          ?.has(interpreter.#termIndexKey(source)) ?? false
      );
    }
    const subclassTargetShapes = new Map();
    function* shapeOf(term) {
      const key = interpreter.#termIndexKey(term);
      let shape = subclassTargetShapes.get(key);
      if (!shape) {
        const selected = outgoing(term);
        const quads = selected instanceof Promise ? yield selected : selected;
        const signature = interpreter.#flatRestrictionSignature(quads);
        shape = {
          self: compact
            ? interpreter.#read.hasAuthoredLiteral(term, OWL_VOCABULARY.hasSelf)
            : quads.some((q) => {
                interpreter.#execution.checkEach();
                return (
                  q.predicate.value === OWL_VOCABULARY.hasSelf &&
                  q.object.termType === "Literal"
                );
              }),
          signature,
          quads: signature === undefined ? undefined : quads,
        };
        subclassTargetShapes.set(key, shape);
      }
      return shape;
    }
    const checkedSubclassTargets = new Set();
    const classExpressionTargets = new Map();
    const isExclusiveCopy = (term) => {
      const rows = runCooperativeSteps(incoming(term));
      return rows instanceof Promise
        ? rows.then((entry) => entry.count === 1)
        : rows.count === 1;
    };
    const repeatedExpression = compact
      ? this.#compactRepeatedExpressionMatcher(isExclusiveCopy)
      : (source, predicate, target) =>
          this.#findRepeatedClassExpressionTarget(
            source,
            predicate,
            target,
            classExpressionTargets,
            isExclusiveCopy,
          );
    return {
      isAsserted: (...args) => runCooperativeSteps(isAsserted(...args)),
      shapeOf: (term) => runCooperativeSteps(shapeOf(term)),
      detachedRestriction: (source, target, nativeSelfTarget) =>
        runCooperativeSteps(
          this.#findDetachedSubclassRestriction(
            source,
            target,
            subclassTargetsBySource,
            checkedSubclassTargets,
            isExclusiveCopy,
            nativeSelfTarget,
            shapeOf,
            outgoing,
            cooperate,
          ),
        ),
      repeatedExpression,
    };
  }

  async #indexReifications() {
    const recoversDetachedRestrictions =
      this.#configuration.parsingMode === "compatible" &&
      this.#configuration.loadAnnotationAxioms;
    const recoversDetachedChains =
      recoversDetachedRestrictions &&
      this.#rdfReconstructionPolicy.recoversDetachedPropertyChainAnnotations;
    const recoversRepeatedClassExpressions =
      recoversDetachedRestrictions &&
      this.#rdfReconstructionPolicy.recoversRepeatedClassExpressionAnnotations;
    const explicitChains = new Set();
    const chainReifications = [];
    const {
      isAsserted,
      shapeOf,
      detachedRestriction: detachedTarget,
      repeatedExpression,
    } = this.#reificationTargets();
    for (const currentQuad of this.#read.indexedQuads({
      predicates: recoversDetachedChains
        ? [OWL_VOCABULARY.propertyChainAxiom]
        : [],
      typeValues: REIFICATION_TYPE_VALUES,
    })) {
      const yielded = this.#execution.cooperate();
      if (yielded) await yielded;
      if (
        recoversDetachedChains &&
        currentQuad.predicate.value === OWL_VOCABULARY.propertyChainAxiom
      ) {
        explicitChains.add(
          this.#reificationKey(
            currentQuad.subject,
            currentQuad.predicate,
            currentQuad.object,
          ),
        );
      }
      if (
        currentQuad.predicate.value !== RDF_VOCABULARY.type ||
        currentQuad.object.termType !== "NamedNode" ||
        !REIFICATION_TYPE_VALUES.includes(currentQuad.object.value)
      ) {
        continue;
      }
      const source = this.#exactlyOne(
        currentQuad.subject,
        OWL_VOCABULARY.annotatedSource,
      );
      const property = this.#exactlyOne(
        currentQuad.subject,
        OWL_VOCABULARY.annotatedProperty,
      );
      const target = this.#exactlyOne(
        currentQuad.subject,
        OWL_VOCABULARY.annotatedTarget,
      );
      requireNamedNode(
        property.object,
        "owl:annotatedProperty requires an IRI object",
      );
      const nodeKey = this.#termIndexKey(currentQuad.subject);
      const predicate = property.object.value;
      const hasAnonymousAxiomTarget =
        currentQuad.object.value === OWL_VOCABULARY.Axiom &&
        target.object.termType === "BlankNode";
      const nativeSelfTarget =
        hasAnonymousAxiomTarget &&
        predicate === RDFS_VOCABULARY.subClassOf &&
        source.object.termType !== "Literal" &&
        this.#configuration.parsingMode === "compatible" &&
        this.#rdfReconstructionPolicy.recoversUnusedSelfRestrictions &&
        shapeOf(target.object).self;
      let detachedRestriction;
      if (
        recoversDetachedRestrictions &&
        hasAnonymousAxiomTarget &&
        (source.object.termType === "NamedNode" ||
          (recoversRepeatedClassExpressions &&
            source.object.termType === "BlankNode")) &&
        predicate === RDFS_VOCABULARY.subClassOf
      ) {
        detachedRestriction = detachedTarget(
          source.object,
          target.object,
          nativeSelfTarget,
        );
      }
      const key = this.#reificationKey(
        source.object,
        property.object,
        detachedRestriction?.baseTarget ?? target.object,
      );
      if (detachedRestriction)
        this.#detachedSubclassRestrictions.set(nodeKey, detachedRestriction);
      if (
        !detachedRestriction &&
        nativeSelfTarget &&
        !this.#axiomReifications.has(key) &&
        !isAsserted(source.object, property.object, target.object)
      ) {
        this.#reifiedSelfSubclasses ??= new Map();
        this.#reifiedSelfSubclasses.set(key, {
          subject: source.object,
          predicate: property.object,
          object: target.object,
        });
      }
      if (
        !detachedRestriction &&
        recoversRepeatedClassExpressions &&
        hasAnonymousAxiomTarget &&
        classExpressionAxiomPredicates.has(predicate) &&
        (source.object.termType === "NamedNode" ||
          (source.object.termType === "BlankNode" &&
            predicate === OWL_VOCABULARY.equivalentClass))
      ) {
        const repeated = repeatedExpression(
          source.object,
          predicate,
          target.object,
        );
        if (repeated) {
          const baseKey = this.#reificationKey(
            source.object,
            property.object,
            repeated.baseTarget,
          );
          const entries =
            this.#repeatedClassExpressionReifications.get(baseKey) ?? [];
          entries.push({ ...repeated, node: currentQuad.subject, key });
          this.#repeatedClassExpressionReifications.set(baseKey, entries);
        }
      }
      this.#reificationNodes.add(nodeKey);
      const isAxiom = currentQuad.object.value === OWL_VOCABULARY.Axiom;
      if (this.#javaRdfTypeHasAnnotationRole) {
        // Axiom nodes own their payload even when publication is disabled
        // or the same node is also marked owl:Annotation.
        this.#javaAnnotationSources ??= new Set();
        this.#javaAnnotationChildren ??= new Map();
        if (isAxiom) this.#javaAnnotationSources.add(nodeKey);
        else {
          const parent = this.#termIndexKey(source.object);
          const children = this.#javaAnnotationChildren.get(parent) ?? [];
          children.push(nodeKey);
          this.#javaAnnotationChildren.set(parent, children);
        }
      }
      if (
        !isAxiom &&
        this.#isJavaRdfTypeProperty(property.object) &&
        target.object.termType === "Literal"
      ) {
        // The released annotation handler chooses by the source link, not by
        // reifier type, target, or the runtime's subject ordering.
        const order = this.#read.sourceOrdinalOf?.(source);
        const reifiers = (this.#javaHeaderTypeReifiers ??= new Map());
        const existing = reifiers.get(key);
        if (!existing || (order !== undefined && order < existing.order))
          reifiers.set(key, { order, node: currentQuad.subject });
      }
      const index = isAxiom
        ? this.#axiomReifications
        : this.#annotationReifications;
      if (isAxiom)
        (this.#axiomReificationPredicates ??= new Set()).add(predicate);
      const nodes = index.get(key) || [];
      nodes.push(currentQuad.subject);
      index.set(key, nodes);
      if (
        recoversDetachedChains &&
        currentQuad.object.value === OWL_VOCABULARY.Axiom &&
        source.object.termType === "NamedNode" &&
        property.object.value === OWL_VOCABULARY.propertyChainAxiom
      ) {
        chainReifications.push({
          baseKey: key,
          superProperty: source.object.value,
          head: target.object,
          node: currentQuad.subject,
        });
      }
      this.#consume(currentQuad);
      this.#consume(source);
      this.#consume(property);
      this.#consume(target);
    }
    // Use RDF term identity for the base, even when a dataset indexes provider IDs.
    for (const { baseKey, superProperty, head, node } of chainReifications) {
      const yielded = this.#execution.cooperate();
      if (yielded) await yielded;
      if (explicitChains.has(baseKey)) continue;
      const chain = this.#readNamedPropertyChain(head);
      if (!chain) continue;
      const signature = JSON.stringify([superProperty, ...chain.members]);
      const entries = this.#propertyChainReifications.get(signature) ?? [];
      entries.push({ baseKey, cells: chain.cells, node });
      this.#propertyChainReifications.set(signature, entries);
    }
  }

  #checkRepeatedClassExpression(_term, depth, listLength) {
    this.#execution.checkEach();
    if (depth !== undefined) this.#checkExpressionDepth(depth);
    if (listLength !== undefined) this.#checkRdfListLength(listLength);
  }

  #compactRepeatedExpressionMatcher(isExclusiveCopy) {
    const outgoing = this.#read.orderedOutgoing;
    const check = (term, depth, listLength) =>
      this.#checkRepeatedClassExpression(term, depth, listLength);
    const cooperate = () => this.#execution.cooperate();
    const traversal = {
      check,
      cooperate,
      isSingleEntry: isExclusiveCopy,
      maxExpressionDepth: this.#configuration.maxExpressionDepth,
      maxRdfListLength: this.#configuration.maxRdfListLength,
    };
    const signatureOf = createRepeatedClassExpressionReader(
      outgoing,
      termKey,
      traversal,
    );
    const isEligible = createRepeatedClassExpressionEligibility(
      outgoing,
      traversal,
    );
    const assertions = new Map(),
      validRoots = new Map();
    const resolveRepeatedBucket = async (roots) => {
      let selected;
      for (const root of roots) {
        const pause = cooperate();
        if (pause) await pause;
        const key = this.#termIndexKey(root);
        if (!validRoots.has(key)) validRoots.set(key, await isEligible(root));
        if (!validRoots.get(key)) continue;
        if (selected) return { kind: "ambiguous" };
        selected = root;
      }
      return selected ? { kind: "unique", root: selected } : { kind: "none" };
    };
    return async (source, predicate, target) => {
      if (!(await isEligible(target, isExclusiveCopy))) return false;
      const signature = await signatureOf(target);
      if (signature === undefined) return false;
      const key = JSON.stringify([termKey(source), predicate]);
      let candidates = assertions.get(key);
      if (!candidates) {
        candidates = new Map();
        const selected = outgoing(source, predicate);
        const rows = selected instanceof Promise ? await selected : selected;
        for (const { object } of rows) {
          const pause = cooperate();
          if (pause) await pause;
          if (object.termType !== "BlankNode") continue;
          const shape = await signatureOf(object);
          if (shape === undefined) continue;
          let bucket = candidates.get(shape);
          if (!bucket) candidates.set(shape, (bucket = { roots: [] }));
          bucket.roots.push(object);
        }
        assertions.set(key, candidates);
      }
      const bucket = candidates.get(signature);
      if (!bucket) return false;
      // The copied occurrence is still checked above on each use. Only the
      // decision for the immutable asserted bucket can be retained.
      if (!bucket.decision) {
        bucket.decision = await resolveRepeatedBucket(bucket.roots);
        bucket.roots = undefined;
      }
      return bucket.decision.kind === "unique";
    };
  }

  #findRepeatedClassExpressionTarget(
    source,
    predicate,
    target,
    targetCache,
    isExclusiveCopy,
  ) {
    const outgoing = (term) => this.#outgoing(term);
    const traversal = {
      check: (term, depth, listLength) =>
        this.#checkRepeatedClassExpression(term, depth, listLength),
    };
    const copied = repeatedClassExpression(
      target,
      outgoing,
      termKey,
      isExclusiveCopy,
      traversal,
    );
    if (!copied) return undefined;
    const key = JSON.stringify([termKey(source), predicate]);
    let targets = targetCache.get(key);
    if (!targets) {
      targets = new Map();
      for (const { object } of this.#outgoing(source, predicate)) {
        this.#execution.checkEach();
        if (object.termType !== "BlankNode") continue;
        const authored = repeatedClassExpression(
          object,
          outgoing,
          termKey,
          undefined,
          traversal,
        );
        if (!authored) continue;
        targets.set(
          authored.signature,
          targets.has(authored.signature)
            ? null
            : { baseTarget: object, baseQuads: authored.quads },
        );
      }
      targetCache.set(key, targets);
    }
    const base = targets.get(copied.signature);
    return base && { ...base, targetQuads: copied.quads };
  }

  *#findDetachedSubclassRestriction(
    source,
    target,
    subclassTargetsBySource,
    checkedSubclassTargets,
    isExclusiveCopy,
    nativeSelfTarget,
    shapeOf,
    outgoing,
    cooperate,
  ) {
    if (
      target.termType !== "BlankNode" ||
      (!nativeSelfTarget && checkedSubclassTargets.has(target.value))
    )
      return undefined;
    checkedSubclassTargets.add(target.value);
    if (!nativeSelfTarget) {
      const exclusive = isExclusiveCopy(target);
      if (!(exclusive instanceof Promise ? yield exclusive : exclusive))
        return undefined;
    }
    const { signature, quads: targetQuads } = yield* shapeOf(target);
    if (signature === undefined) return undefined;
    // An RDF/XML exporter can repeat a restriction under owl:annotatedTarget.
    // Attach its annotations only when one asserted subclass triple has that shape.
    const sourceKey = this.#termIndexKey(source);
    let bySignature = subclassTargetsBySource.get(sourceKey);
    if (!bySignature) {
      bySignature = new Map();
      const selected = outgoing(source, RDFS_VOCABULARY.subClassOf);
      const rows = selected instanceof Promise ? yield selected : selected;
      for (const { object } of rows) {
        const turn = cooperate?.();
        if (turn) yield turn;
        if (object.termType !== "BlankNode") continue;
        const shape = (yield* shapeOf(object)).signature;
        if (shape !== undefined)
          bySignature.set(shape, bySignature.has(shape) ? null : object);
      }
      subclassTargetsBySource.set(sourceKey, bySignature);
    }
    const baseTarget = bySignature.get(signature);
    return baseTarget &&
      this.#termIndexKey(baseTarget) !== this.#termIndexKey(target)
      ? { baseTarget, targetQuads, source }
      : undefined;
  }

  #flatRestrictionSignature(quads) {
    if (quads.length !== 3 && quads.length !== 4) return undefined;
    const terms = new Map(
      quads.map(({ predicate, object }) => [predicate.value, object]),
    );
    const type = terms.get(RDF_VOCABULARY.type);
    if (
      terms.size !== quads.length ||
      type?.termType !== "NamedNode" ||
      type.value !== OWL_VOCABULARY.Restriction ||
      terms.get(OWL_VOCABULARY.onProperty)?.termType !== "NamedNode"
    ) {
      return undefined;
    }
    const hasNamedExistential =
      quads.length === 3 &&
      terms.get(OWL_VOCABULARY.someValuesFrom)?.termType === "NamedNode";
    const cardinality = terms.get(OWL_VOCABULARY.minQualifiedCardinality);
    const hasNamedMinimumCardinality =
      quads.length === 4 &&
      terms.get(OWL_VOCABULARY.onClass)?.termType === "NamedNode" &&
      cardinality?.termType === "Literal" &&
      cardinality.datatype.value === `${XSD_NAMESPACE}nonNegativeInteger`;
    const hasSelf =
      this.#rdfReconstructionPolicy.recoversUnusedSelfRestrictions &&
      quads.length === 3 &&
      terms.get(OWL_VOCABULARY.hasSelf)?.termType === "Literal";
    if (!hasNamedExistential && !hasNamedMinimumCardinality && !hasSelf)
      return undefined;
    return JSON.stringify(
      [...terms]
        .map(([predicate, object]) => [predicate, termKey(object)])
        .sort(),
    );
  }

  #readNamedPropertyChain(head) {
    const members = [];
    const cells = [];
    const visited = new Set();
    let node = head;
    while (node.termType === "BlankNode") {
      this.#execution.checkEach();
      if (
        visited.has(node.value) ||
        members.length >= this.#configuration.maxRdfListLength
      ) {
        return undefined;
      }
      visited.add(node.value);
      const first = this.#outgoing(node, RDF_VOCABULARY.first);
      const rest = this.#outgoing(node, RDF_VOCABULARY.rest);
      if (
        first.length !== 1 ||
        rest.length !== 1 ||
        first[0].object.termType !== "NamedNode"
      ) {
        return undefined;
      }
      members.push(first[0].object.value);
      cells.push(first[0], rest[0]);
      node = rest[0].object;
    }
    if (
      members.length >= 2 &&
      node.termType === "NamedNode" &&
      node.value === RDF_VOCABULARY.nil
    ) {
      return { members, cells };
    }
    return undefined;
  }

  async #appendDetachedPropertyChainAnnotationGroups(baseQuad, chain, groups) {
    if (
      !this.#propertyChainReifications.size ||
      baseQuad.subject.termType !== "NamedNode" ||
      !chain.every(({ kind }) => kind === OWLObjectKind.OBJECT_PROPERTY)
    ) {
      return;
    }
    // The Java RDF/XML writer can serialize the reified target as a second list.
    // Match its ordered named properties before consuming that list's triples.
    const signature = JSON.stringify([
      baseQuad.subject.value,
      ...chain.map(({ iri }) => iri.value),
    ]);
    for (const entry of this.#propertyChainReifications.get(signature) ?? []) {
      this.#retainedAxiomAnnotationBases.add(entry.baseKey);
      for (const cell of entry.cells) this.#consume(cell);
      groups.push(await this.#nodeAnnotations(entry.node, 0));
    }
  }

  #axiomReificationNodes(baseQuad, retainLogicalAnnotations = false) {
    const headerOnly =
      !this.#configuration.loadAnnotationAxioms &&
      !retainLogicalAnnotations &&
      !this.#javaRdfTypeHasAnnotationRole;
    if (
      (headerOnly && this.#javaAxiomHeader === undefined) ||
      !this.#axiomReificationPredicates?.has(baseQuad.predicate.value)
    ) {
      return [];
    }
    const key = this.#reificationKey(
      baseQuad.subject,
      baseQuad.predicate,
      baseQuad.object,
    );
    const nodes = this.#axiomReifications.get(key) ?? [];
    // A selected header can itself reify a logical axiom. Keep each
    // matching node's group separate, even with standalone assertions off.
    if (
      headerOnly &&
      !nodes.some((node) => {
        this.#execution.checkEach();
        return this.#termIndexKey(node) === this.#javaAxiomHeader;
      })
    )
      return [];
    if (nodes.length) this.#retainedAxiomAnnotationBases.add(key);
    return nodes;
  }

  // Most statements have no reifying axiom node. For them this returns the
  // empty groups at once, so a caller need not await; otherwise it returns the
  // promise of #axiomAnnotationGroups. The nodes are looked up once either way.
  #axiomAnnotationGroupsNow(baseQuad) {
    const nodes = this.#axiomReificationNodes(baseQuad);
    return nodes.length ? this.#annotationGroupsOf(nodes) : [];
  }

  #axiomAnnotationGroups(baseQuad, retainPayload = false) {
    // Java visits a reified property statement before ordinary resources.
    // Its payload still decorates the logical axiom when publication of
    // standalone annotation assertions is disabled.
    const retainLogicalAnnotations =
      retainPayload ||
      (this.#javaAssertionObjectPropertyIris &&
        (baseQuad.predicate.value === OWL_VOCABULARY.propertyChainAxiom ||
          baseQuad.predicate.value === RDFS_VOCABULARY.domain ||
          (baseQuad.predicate.value === RDF_VOCABULARY.type &&
            baseQuad.object.value === OWL_VOCABULARY.FunctionalProperty)) &&
        this.#hasJavaReifier(baseQuad)) ||
      ((baseQuad.predicate.value === OWL_VOCABULARY.propertyDisjointWith ||
        baseQuad.predicate.value === OWL_VOCABULARY.equivalentProperty) &&
        (this.#hasJavaLogicalPair(baseQuad.subject) ||
          this.#hasJavaLogicalPair(baseQuad.object)));
    return this.#annotationGroupsOf(
      this.#axiomReificationNodes(baseQuad, retainLogicalAnnotations),
      retainLogicalAnnotations,
    );
  }

  async #annotationGroupsOf(nodes, retainLogicalAnnotations = false) {
    const groups = [];
    let hasHeader = false;
    for (const node of nodes) {
      // The Java rdf:type marker and its siblings belong to the owning
      // logical axiom even when standalone annotation axioms are disabled.
      const nested = await this.#nodeAnnotations(
        node,
        0,
        this.#javaRdfTypeHasAnnotationRole ||
          retainLogicalAnnotations ||
          !this.#configuration.loadAnnotationAxioms
          ? { axiomAnnotation: true }
          : undefined,
      );
      groups.push(nested);
      const key = this.#termIndexKey(node);
      if (key === this.#javaAxiomHeader) hasHeader = true;
      const detached = this.#detachedSubclassRestrictions.get(key);
      if (
        !detached ||
        (!nested.length &&
          !detached.targetQuads.some(
            (quad) => quad.predicate.value === OWL_VOCABULARY.hasSelf,
          ))
      )
        continue;
      for (const quad of detached.targetQuads) this.#consume(quad);
      if (this.#configuration.collectWarnings)
        warnDetachedSubclassAnnotation(this.#diagnostics, detached.source);
    }
    // On a Java header's logical axiom, a structural-only sibling does
    // not add an unannotated copy alongside the annotated groups.
    if (hasHeader && groups.length > 1) {
      let count = 0;
      for (const group of groups) {
        this.#execution.checkEach();
        if (group.length) groups[count++] = group;
      }
      groups.length = count || 1;
    }
    return groups;
  }

  async #axiomAnnotations(baseQuad) {
    return (await this.#axiomAnnotationGroups(baseQuad)).flat();
  }

  #addAxiomWithAnnotationGroups(axiom, groups) {
    if (groups.length === 0) {
      this.#transaction.addAxiom(axiom);
      return;
    }
    if (
      groups.length > 1 &&
      this.#configuration.parsingMode === "preserve" &&
      this.#rdfReconstructionPolicy.mergesReifiedAxiomsInPreserveMode
    ) {
      this.#transaction.addAxiom(axiom.getAnnotatedAxiom(groups.flat()));
      return;
    }
    // OWL 2 RDF mapping, Table 17: each owl:Axiom node supplies its own annotations.
    for (const annotations of groups) {
      this.#transaction.addAxiom(
        annotations.length ? axiom.getAnnotatedAxiom(annotations) : axiom,
      );
    }
  }

  #repeatedClassExpressionReificationsFor(baseQuad) {
    if (
      !this.#repeatedClassExpressionReifications.size ||
      baseQuad.object.termType !== "BlankNode" ||
      !classExpressionAxiomPredicates.has(baseQuad.predicate.value)
    )
      return undefined;
    const key = this.#reificationKey(
      baseQuad.subject,
      baseQuad.predicate,
      baseQuad.object,
    );
    return this.#repeatedClassExpressionReifications.get(key);
  }

  async #appendRepeatedClassExpressionAnnotationGroups(
    baseQuad,
    entries,
    groups,
  ) {
    for (const { baseQuads, targetQuads, node, key } of entries) {
      // Copy only syntax consumed by a class expression on an accepted axiom.
      if (!baseQuads.every((quad) => this.#isConsumed(quad))) continue;
      const nested = await this.#nodeAnnotations(node, 0);
      if (!nested.length) continue;
      groups.push(nested);
      this.#retainedAxiomAnnotationBases.add(key);
      for (const quad of targetQuads) this.#consume(quad);
      if (this.#configuration.collectWarnings)
        warnRepeatedClassAnnotation(
          this.#diagnostics,
          baseQuad.subject,
          baseQuad.predicate,
        );
    }
  }

  // Both the axiom reader and the assertion reader must agree on ownership
  // before either consumes a row. Java treats owl:Thing as class membership
  // but retains other reserved names such as owl:Nothing on the axiom.
  #javaAxiomTypeRole(object) {
    if (object.termType === "Literal")
      return this.#javaRdfTypeHasAnnotationRole ? "annotation" : "structural";
    if (object.termType !== "NamedNode") return "structural";
    const iri = object.value;
    if (
      iri === OWL_VOCABULARY.DeprecatedClass ||
      iri === OWL_VOCABULARY.DeprecatedProperty
    )
      return "deprecated";
    if (iri === RDF_VOCABULARY.List || iri === OWL_VOCABULARY.Annotation)
      return "structural";
    if (RDF_AXIOM_NODE_TYPES.has(iri))
      return this.#javaRdfTypeHasAnnotationRole ? "annotation" : "structural";
    if (NON_ASSERTION_TYPES.has(iri) || DECLARATION_CONSTRUCTORS.has(iri))
      return "structural";
    if (
      this.#javaRdfTypeHasAnnotationRole &&
      iri !== OWL_VOCABULARY.Thing &&
      [RDF_NAMESPACE, RDFS_NAMESPACE, OWL_NAMESPACE, XSD_NAMESPACE].some(
        (namespace) => iri.startsWith(namespace),
      )
    )
      return "annotation";
    return "class";
  }

  async #nodeAnnotations(node, depth, options) {
    this.#checkAnnotationDepth(depth);
    this.#javaAnnotationSources?.add(this.#termIndexKey(node));
    const annotations = [];
    if (
      !options &&
      (this.#javaRdfTypeHasAnnotationRole ||
        this.#javaAxiomHeader === this.#termIndexKey(node)) &&
      this.#isRdfAxiomNode(node)
    )
      options = { axiomAnnotation: true };
    for (const currentQuad of this.#outgoing(node)) {
      const { predicate, object } = currentQuad;
      const javaAxiomType = this.#isJavaRdfTypeProperty(predicate);
      if (javaAxiomType) {
        if (
          !this.#isRdfAxiomNode(node) ||
          this.#javaAxiomTypeRole(object) !== "annotation"
        )
          continue;
      } else if (!this.#annotationPropertyIris.has(predicate.value)) {
        continue;
      }
      const annotation = await this.#annotationFromQuad(
        currentQuad,
        depth,
        javaAxiomType
          ? {
              ...options,
              axiomAnnotation: true,
              propertyOverride: this.#dataFactory.getOWLAnnotationProperty(
                this.#iri.create(predicate.value),
              ),
            }
          : options,
      );
      if (annotation) {
        annotations.push(annotation);
      }
    }
    return annotations;
  }

  async #annotationFromQuad(
    currentQuad,
    depth,
    {
      propertyOverride,
      ontologyAnnotation = false,
      axiomAnnotation = false,
      javaHeaderType = false,
    } = {},
  ) {
    this.#checkAnnotationDepth(depth);
    this.#consume(currentQuad);
    if (
      !ontologyAnnotation &&
      !axiomAnnotation &&
      !this.#configuration.loadAnnotationAxioms
    ) {
      return undefined;
    }
    let nestedNodes = [];
    if (this.#annotationReifications.size > 0) {
      const key = this.#reificationKey(
        currentQuad.subject,
        currentQuad.predicate,
        currentQuad.object,
      );
      if (javaHeaderType) {
        const selected = this.#javaRdfTypeHasAnnotationRole
          ? this.#javaHeaderTypeReifiers?.get(key)
          : undefined;
        for (const node of this.#annotationReifications.get(key) ?? []) {
          this.#execution.checkEach();
          if (node === selected?.node) nestedNodes.push(node);
          else {
            // Java consumes the other payloads without attaching them to
            // the header or exposing their comments as unparsed triples.
            await this.#nodeAnnotations(node, depth + 1, {
              ontologyAnnotation,
            });
          }
        }
      } else {
        nestedNodes = this.#annotationReifications.get(key) || [];
      }
      if (nestedNodes.length) this.#retainedAnnotationBases.add(key);
    }
    const nested = [];
    for (const node of nestedNodes) {
      nested.push(
        ...(await this.#nodeAnnotations(node, depth + 1, {
          ontologyAnnotation,
          axiomAnnotation,
        })),
      );
    }
    return this.#dataFactory.getOWLAnnotation(
      propertyOverride ?? this.#annotationProperty(currentQuad.predicate),
      this.#annotationValue(currentQuad.object),
      nested,
    );
  }

  // Named equivalences can be consumed before a later declaration changes
  // the graph. Keep those decisions local to the equivalence handler.
  #javaEquivalenceRoles() {
    if (
      !this.#javaRangeEvidence ||
      !this.#dataset.match(
        null,
        rdfDataFactory.namedNode(OWL_VOCABULARY.equivalentClass),
        null,
        null,
      ).size
    )
      return;
    const classes = new Set([OWL_VOCABULARY.Thing, OWL_VOCABULARY.Nothing]);
    const blankClasses = new Set();
    const markClass = (term) => {
      if (term.termType === "NamedNode") classes.add(term.value);
      else if (term.termType === "BlankNode")
        blankClasses.add(this.#termIndexKey(term));
    };
    const datatypes = new Set(JAVA_RDF_DATATYPES);
    const roles = new Map();
    const predicates = [
      RDF_VOCABULARY.type,
      OWL_VOCABULARY.equivalentClass,
      RDFS_VOCABULARY.subClassOf,
      OWL_VOCABULARY.disjointWith,
      OWL_VOCABULARY.complementOf,
    ];
    const imported = this.#javaImportedSignature?.(() =>
      this.#execution.checkEach(),
    );
    if (imported) predicates.push(OWL_VOCABULARY.imports);
    for (const quad of this.#read.sourceQuads({
      predicates,
      typeValues: [],
    })) {
      this.#execution.checkEach();
      const { subject, object, predicate } = quad;
      if (!SUBJECT_TERM_TYPES.has(object.termType)) continue;
      if (predicate.value === RDF_VOCABULARY.type) {
        if (
          object.value === RDFS_VOCABULARY.Datatype ||
          object.value === OWL_VOCABULARY.DataRange
        ) {
          if (subject.termType === "NamedNode") datatypes.add(subject.value);
        } else if (
          object.value === OWL_VOCABULARY.Class ||
          object.value === RDFS_VOCABULARY.Class ||
          object.value === OWL_VOCABULARY.Restriction
        )
          markClass(subject);
        else if (this.#javaAxiomTypeRole(object) === "class") markClass(object);
        continue;
      }
      if (predicate.value === OWL_VOCABULARY.imports) {
        if (object.termType === "NamedNode") {
          for (const { kind, iri } of imported(object.value)) {
            this.#execution.checkEach();
            if (kind === OWLObjectKind.CLASS) classes.add(iri.value);
            else if (kind === OWLObjectKind.DATATYPE) datatypes.add(iri.value);
          }
        }
        continue;
      }
      if (predicate.value !== OWL_VOCABULARY.equivalentClass) {
        markClass(subject);
        markClass(object);
        continue;
      }
      if (subject.termType !== "NamedNode") continue;
      if (object.termType !== "NamedNode") {
        if (blankClasses.has(this.#termIndexKey(object)))
          classes.add(subject.value);
        // An earlier datatype definition can already have established this
        // name as a datatype, even when it also has an explicit class role.
        else if (datatypes.has(subject.value) && this.#isDataRangeTerm(object))
          roles.set(quadKey(quad), true);
        continue;
      }
      const known = classes.has(object.value)
        ? classes
        : datatypes.has(object.value)
          ? datatypes
          : classes.has(subject.value)
            ? classes
            : datatypes.has(subject.value)
              ? datatypes
              : undefined;
      if (!known) continue;
      const key = quadKey(quad);
      if (roles.has(key)) continue;
      roles.set(key, known === datatypes);
      known.add(subject.value);
      known.add(object.value);
    }
    return roles;
  }

  async #readClassAxioms() {
    const javaRoles = this.#javaEquivalenceRoles();
    for (const currentQuad of this.#read.indexedQuads({
      predicates: CLASS_AXIOM_PREDICATES,
    })) {
      const yielded = this.#execution.cooperate();
      if (yielded) await yielded;
      if (this.#isConsumed(currentQuad)) continue;
      let axiom;
      const groups = await this.#axiomAnnotationGroups(currentQuad);
      if (currentQuad.predicate.value === RDFS_VOCABULARY.subClassOf) {
        axiom = this.#dataFactory.getOWLSubClassOfAxiom(
          await this.#classExpression(currentQuad.subject, 0),
          await this.#classExpression(currentQuad.object, 0),
        );
      } else if (
        currentQuad.predicate.value === OWL_VOCABULARY.equivalentClass
      ) {
        const dispatched = javaRoles?.get(quadKey(currentQuad));
        let dataDefinition =
          dispatched ??
          (this.#isDataRangeTerm(currentQuad.subject) ||
            (currentQuad.subject.termType === "NamedNode" &&
              this.#javaRangeEvidence &&
              (this.#javaRangeEvidence.definitions.has(
                currentQuad.subject.value,
              ) ||
                (currentQuad.object.termType === "NamedNode" &&
                  this.#isJavaRdfTypeDatatype(currentQuad.object)))));
        const classOperand =
          dispatched === false ||
          (dispatched === undefined &&
            dataDefinition &&
            this.#javaRangeEvidence &&
            this.#javaClassOnlyOperand(currentQuad.object));
        if (classOperand) dataDefinition = false;
        if (
          this.#configuration.parsingMode === "preserve" &&
          dataDefinition &&
          this.#isKnownClassExpressionTerm(currentQuad.subject)
        ) {
          const data = this.#isDataRangeTerm(currentQuad.object);
          const object = this.#isKnownClassExpressionTerm(currentQuad.object);
          if (data === object)
            throw new OWLSyntaxError(
              "The equivalence does not identify one class or datatype role",
              { reason: "RDF_AMBIGUOUS_CLASS_ROLE" },
            );
          dataDefinition = data;
        }
        if (dataDefinition) {
          axiom = this.#dataFactory.getOWLDatatypeDefinitionAxiom(
            this.#dataFactory.getOWLDatatype(
              this.#iri.create(
                requireNamedNode(
                  currentQuad.subject,
                  "A datatype definition requires an IRI datatype",
                ).value,
              ),
            ),
            this.#javaRangeEvidence &&
              currentQuad.object.termType === "NamedNode"
              ? this.#dataFactory.getOWLDatatype(
                  this.#iri.create(currentQuad.object.value),
                )
              : await this.#dataRange(currentQuad.object, 0),
          );
        } else {
          axiom = this.#equivalentClassesAxiom(
            classOperand && currentQuad.subject.termType === "NamedNode"
              ? this.#dataFactory.getOWLClass(
                  this.#iri.create(currentQuad.subject.value),
                )
              : await this.#classExpression(currentQuad.subject, 0),
            classOperand && currentQuad.object.termType === "NamedNode"
              ? this.#dataFactory.getOWLClass(
                  this.#iri.create(currentQuad.object.value),
                )
              : await this.#classExpression(currentQuad.object, 0),
          );
        }
      } else if (currentQuad.predicate.value === OWL_VOCABULARY.disjointWith) {
        axiom = this.#dataFactory.getOWLDisjointClassesAxiom([
          await this.#classExpression(currentQuad.subject, 0),
          await this.#classExpression(currentQuad.object, 0),
        ]);
      } else if (
        currentQuad.predicate.value === OWL_VOCABULARY.disjointUnionOf
      ) {
        const owlClass = this.#dataFactory.getOWLClass(
          this.#iri.create(
            requireNamedNode(
              currentQuad.subject,
              "owl:disjointUnionOf requires an IRI class subject",
            ).value,
          ),
        );
        const classExpressions = await this.#rdfList(currentQuad, (item) =>
          this.#classExpression(item, 1),
        );
        this.#requireListArity(
          classExpressions,
          2,
          OWL_VOCABULARY.disjointUnionOf,
        );
        axiom = this.#dataFactory.getOWLDisjointUnionAxiom(
          owlClass,
          classExpressions,
        );
      } else if (
        currentQuad.subject.termType === "NamedNode" &&
        [
          OWL_VOCABULARY.complementOf,
          OWL_VOCABULARY.intersectionOf,
          OWL_VOCABULARY.oneOf,
          OWL_VOCABULARY.unionOf,
        ].includes(currentQuad.predicate.value)
      ) {
        if (this.#configuration.parsingMode === "preserve")
          throw new OWLSyntaxError(
            "Named OWL 1 class-expression recovery is unavailable in preserve mode",
            { reason: "RDF_LEGACY_CLASS_RECOVERY" },
          );
        axiom = await this.#owl1CompatibleNamedClassAxiom(currentQuad);
      } else {
        continue;
      }
      if (axiom) {
        const repeated =
          this.#repeatedClassExpressionReificationsFor(currentQuad);
        if (repeated)
          await this.#appendRepeatedClassExpressionAnnotationGroups(
            currentQuad,
            repeated,
            groups,
          );
        this.#addAxiomWithAnnotationGroups(axiom, groups);
      }
      this.#consume(currentQuad);
    }
  }

  async #owl1CompatibleNamedClassAxiom(
    currentQuad,
    annotate = true,
    operand = (read) => read(),
  ) {
    const namedClass = await operand(() =>
      this.#classExpression(currentQuad.subject, 0),
    );
    const expression = await operand(() =>
      this.#owl1NamedClassOperand(currentQuad),
    );
    return this.#equivalentClassesAxiom(
      namedClass,
      expression,
      annotate,
      currentQuad.predicate.value,
    );
  }

  async #owl1NamedClassOperand(currentQuad) {
    if (currentQuad.predicate.value === OWL_VOCABULARY.complementOf) {
      return this.#dataFactory.getOWLObjectComplementOf(
        await this.#classExpression(currentQuad.object, 1),
      );
    }
    if (currentQuad.predicate.value === OWL_VOCABULARY.oneOf) {
      if (this.#scopedExpressions?.selectClass) {
        const list = await this.#typedList(
          currentQuad,
          (item) =>
            item.termType === "Literal"
              ? OMIT_TYPED_MEMBER
              : this.#typedIndividual(item),
          "individual",
          0,
        );
        if (!list.physicalCount)
          return this.#dataFactory.getOWLClass(
            this.#iri.create(OWL_VOCABULARY.Nothing),
          );
        return this.#projectExpressionList(
          list,
          "getOWLObjectOneOf",
          (members) => this.#dataFactory.getOWLObjectOneOf(members),
        );
      }
      const individuals = await this.#rdfList(currentQuad, (item) =>
        this.#individual(
          requireNamedNode(
            item,
            "An OWL 1 compatible named-class enumeration requires named individuals",
          ),
        ),
      );
      return individuals.length === 0
        ? this.#dataFactory.getOWLClass(
            this.#iri.create(OWL_VOCABULARY.Nothing),
          )
        : this.#dataFactory.getOWLObjectOneOf(individuals);
    }
    return this.#objectBooleanClassList(currentQuad, 1);
  }

  #equivalentClassesAxiom(
    left,
    right,
    annotate = true,
    predicate = OWL_VOCABULARY.equivalentClass,
  ) {
    if (this.#scopedExpressions?.equivalentClasses)
      return this.#scopedExpressions.equivalentClasses(
        left,
        right,
        annotate,
        predicate,
      );
    return left.equals(right) && this.#configuration.parsingMode !== "preserve"
      ? undefined
      : this.#dataFactory.getOWLEquivalentClassesAxiom([left, right]);
  }

  #classExpressionList(edge, memberDepth) {
    return this.#typedList(
      edge,
      (item) => {
        if (
          item.termType === "Literal" &&
          this.#scopedExpressions?.selectClass
        ) {
          this.#scopedExpressions.validated = false;
          this.#checkExpressionDepth(memberDepth);
          return this.#dataFactory.getOWLClass(
            this.#iri.create(OWL_VOCABULARY.Thing),
          );
        }
        this.#scopedExpressions?.classListMember?.(item);
        return this.#classExpression(item, memberDepth);
      },
      "class expression",
      memberDepth,
    );
  }

  async #objectBooleanClassList(edge, memberDepth) {
    const list = await this.#classExpressionList(edge, memberDepth);
    // Empty compatible Booleans call getOWLClass, which may be overridden
    // independently of the union or intersection constructor.
    if (!list.members.length)
      return this.#normalizedObjectBooleanExpression(
        edge.predicate.value,
        list.members,
      );
    const operation =
      edge.predicate.value === OWL_VOCABULARY.intersectionOf
        ? "getOWLObjectIntersectionOf"
        : "getOWLObjectUnionOf";
    return this.#projectExpressionList(list, operation, (members) =>
      this.#normalizedObjectBooleanExpression(edge.predicate.value, members),
    );
  }

  async #projectExpressionList(list, operation, construct, datatype) {
    // The completed list fixes the retained operands and physical count. The
    // typed reader still validates depth, dependencies and effects on each
    // use. Only the live reader shares records, never detached validation.
    if (!this.#scopedExpressions?.liveLists) return construct(list.members);
    const projection = await this.#scopedExpressions.memberProjection(
      list,
      operation,
      datatype,
    );
    if (!projection) return construct(list.members);
    if (projection.expression) return projection.expression;
    const value = construct(projection.inputs);
    if (isNativeStructuralValue(value)) {
      projection.expression = value;
      projection.publish();
    }
    return value;
  }

  #normalizedObjectBooleanExpression(predicate, operands) {
    if (this.#configuration.parsingMode === "preserve")
      this.#requireListArity(operands, 2, predicate);
    if (
      operands.length === 1 &&
      !this.#retainsSingletonObjectBooleans &&
      this.#configuration.parsingMode !== "preserve"
    ) {
      return operands[0];
    }
    if (
      operands.length === 0 &&
      this.#configuration.parsingMode !== "preserve"
    ) {
      return this.#dataFactory.getOWLClass(
        this.#iri.create(
          predicate === OWL_VOCABULARY.intersectionOf
            ? OWL_VOCABULARY.Thing
            : OWL_VOCABULARY.Nothing,
        ),
      );
    }
    if (this.#configuration.parsingMode === "strict") {
      requireTwoDistinctBooleanOperands(operands);
    }
    return predicate === OWL_VOCABULARY.intersectionOf
      ? this.#dataFactory.getOWLObjectIntersectionOf(operands)
      : this.#dataFactory.getOWLObjectUnionOf(operands);
  }

  *#propertyAxiomStatements() {
    // Let chain lists supply their member roles before choosing a Java
    // domain. Read the domain index directly instead of retaining a queue.
    const java = this.#javaAssertionObjectPropertyIris;
    yield* this.#read.indexedQuads({
      predicates: java ? JAVA_NON_DOMAIN_PREDICATES : PROPERTY_AXIOM_PREDICATES,
    });
    if (java)
      yield* this.#read.indexedQuads({ predicates: [RDFS_VOCABULARY.domain] });
  }

  async #readPropertyAxioms() {
    for (const currentQuad of this.#propertyAxiomStatements()) {
      const yielded = this.#execution.cooperate();
      if (yielded) await yielded;
      if (this.#isConsumed(currentQuad)) continue;
      const predicate = currentQuad.predicate.value;
      // An anonymous inverse superproperty fixes the role of this axiom
      // independently of the named property's document-wide range winner.
      const selectedCategory =
        predicate === RDFS_VOCABULARY.subPropertyOf &&
        currentQuad.object.termType === "BlankNode" &&
        (this.#hasJavaLogicalPair(currentQuad.subject) ||
          (this.#javaRangeEvidence &&
            !this.#propertyCategoryOf(currentQuad.subject) &&
            this.#objectPropertyExpressionCache.has(
              termKey(currentQuad.object),
            )))
          ? "object"
          : this.#preservedAxiomCategory(currentQuad);
      let axiom;
      let groups =
        this.#javaAssertionObjectPropertyIris &&
        predicate === OWL_VOCABULARY.equivalentProperty
          ? undefined
          : await this.#axiomAnnotationGroups(currentQuad);
      if (predicate === RDFS_VOCABULARY.subPropertyOf) {
        // Strict mode is left to the dispatch below, whose strict accessors
        // already reject the document and say more precisely why. Only the
        // compatible-mode recovery is at issue here.
        const crossing =
          this.#configuration.parsingMode === "compatible" &&
          this.#isCrossCategorySubProperty(currentQuad);
        if (
          crossing &&
          !this.#rdfReconstructionPolicy.usesJavaResourcePropertyTyping
        ) {
          this.#consume(currentQuad);
          if (this.#configuration.collectWarnings) {
            this.#diagnostics.push({
              code: "RDF_CROSS_CATEGORY_SUBPROPERTY",
              message:
                "A sub-property triple related two different property categories and was ignored",
              severity: "warning",
              subProperty: currentQuad.subject.value,
              superProperty: currentQuad.object.value,
            });
          }
          continue;
        }
        const javaRoleConflict =
          this.#configuration.parsingMode === "compatible" &&
          this.#rdfReconstructionPolicy.usesJavaResourcePropertyTyping &&
          this.#hasJavaSubPropertyConflict(currentQuad);
        if (javaRoleConflict) {
          // The native subproperty handler first tries a shared logical role,
          // then dispatches on the super-property's role for this axiom alone.
          axiom = this.#javaSubPropertyAxiom(currentQuad);
          if (!axiom) {
            this.#consume(currentQuad);
            continue;
          }
        } else if (
          this.#isAnnotationPropertyTerm(currentQuad.subject, selectedCategory)
        ) {
          if (
            this.#configuration.parsingMode === "compatible" &&
            this.#rdfReconstructionPolicy.usesJavaResourcePropertyTyping &&
            !this.#configuration.loadAnnotationAxioms
          ) {
            this.#consume(currentQuad);
            continue;
          }
          axiom = this.#dataFactory.getOWLSubAnnotationPropertyOfAxiom(
            this.#annotationProperty(currentQuad.subject),
            this.#annotationProperty(currentQuad.object),
          );
        } else if (
          this.#isDataPropertyTerm(currentQuad.subject, selectedCategory)
        ) {
          axiom = this.#dataFactory.getOWLSubDataPropertyOfAxiom(
            this.#dataProperty(currentQuad.subject),
            this.#dataPropertyForAxiom(currentQuad.object),
          );
        } else if (
          this.#isObjectPropertyTerm(currentQuad.subject, selectedCategory)
        ) {
          axiom = this.#dataFactory.getOWLSubObjectPropertyOfAxiom(
            await this.#objectPropertyExpression(currentQuad.subject, 0),
            await this.#objectPropertyExpressionForAxiom(currentQuad.object, 0),
          );
        } else {
          continue;
        }
      } else if (predicate === OWL_VOCABULARY.propertyChainAxiom) {
        const reifiedChain =
          this.#javaResourceOrder && this.#hasJavaReifier(currentQuad);
        const chain = await this.#rdfList(currentQuad, (item) => {
          if (this.#javaResourceOrder && item.termType === "NamedNode") {
            if (reifiedChain) this.#recordJavaLogicalRole(item, "object");
            else if (this.#javaChainPrecedes(currentQuad.subject, item))
              this.#javaResourceOrder.chainMembers.add(item.value);
          }
          return this.#objectPropertyExpression(item, 1);
        });
        this.#requireListArity(chain, 2, OWL_VOCABULARY.propertyChainAxiom);
        await this.#appendDetachedPropertyChainAnnotationGroups(
          currentQuad,
          chain,
          groups,
        );
        axiom = this.#dataFactory.getOWLSubPropertyChainOfAxiom(
          chain,
          await this.#objectPropertyExpression(currentQuad.subject, 0),
        );
      } else if (
        predicate === OWL_VOCABULARY.equivalentProperty ||
        predicate === OWL_VOCABULARY.propertyDisjointWith
      ) {
        const { subject, object } = currentQuad;
        const equivalent = predicate === OWL_VOCABULARY.equivalentProperty;
        const javaTyping = equivalent && this.#javaAssertionObjectPropertyIris;
        // A Java logical pair can contribute both axioms. Intersect the
        // endpoints' fixed roles before converting either property.
        const retained =
          this.#hasJavaLogicalPair(subject) ||
          this.#hasJavaLogicalPair(object) ||
          (this.#javaAssertionObjectPropertyIris &&
            (!equivalent ||
              [subject, object].some(
                (term) =>
                  this.#hasJavaRangeEvidence(term) ||
                  this.#javaRangeEvidence?.existentials?.has(term.value),
              )));
        const terms = [subject, object];
        const asData = retained
          ? terms.every((term) => this.#javaHasLogicalRole(term, "data"))
          : this.#isDataPropertyTerm(subject, selectedCategory) &&
            (!javaTyping || this.#isDataPropertyTerm(object));
        const asObject = retained
          ? terms.every((term) => this.#javaHasLogicalRole(term, "object"))
          : !asData &&
            this.#isObjectPropertyTerm(subject, selectedCategory) &&
            (!javaTyping ||
              terms.every(
                (term) =>
                  term.termType === "BlankNode" || javaTyping.has(term.value),
              ));
        if (!asData && !asObject) continue;
        if (asData) {
          const properties = terms.map((term) =>
            retained
              ? this.#dataPropertyForAxiom(term, true)
              : this.#dataProperty(term),
          );
          axiom = equivalent
            ? this.#dataFactory.getOWLEquivalentDataPropertiesAxiom(properties)
            : this.#dataFactory.getOWLDisjointDataPropertiesAxiom(properties);
        }
        if (asObject) {
          if (axiom) {
            groups ??= await this.#axiomAnnotationGroups(currentQuad);
            this.#addAxiomWithAnnotationGroups(axiom, groups);
            // Java consumes a disjoint statement's reifiers with its first
            // axiom. Equivalence shares the groups across both readings.
            if (!equivalent) groups = [];
          }
          const property = (term) =>
            retained
              ? this.#objectPropertyExpressionForAxiom(term, 0)
              : this.#objectPropertyExpression(term, 0);
          const properties = [await property(subject), await property(object)];
          axiom = equivalent
            ? this.#dataFactory.getOWLEquivalentObjectPropertiesAxiom(
                properties,
              )
            : this.#dataFactory.getOWLDisjointObjectPropertiesAxiom(properties);
        }
      } else if (predicate === RDFS_VOCABULARY.domain) {
        const javaRoles = this.#javaPropertyAxiomRoles(currentQuad);
        const nativeRoles = this.#javaPunnedPropertyRoles?.get(
          currentQuad.subject.value,
        );
        const implicitAnnotationDomain =
          currentQuad.subject.termType === "NamedNode" &&
          (this.#implicitAnnotationDomainIris?.has(currentQuad.subject.value) ||
            (javaRoles &&
              !javaRoles.object &&
              !javaRoles.data &&
              currentQuad.object.termType === "NamedNode") ||
            (this.#javaRangeEvidence?.annotationDomains?.has(
              currentQuad.subject.value,
            ) &&
              !this.#propertyCategoryOf(currentQuad.subject)));
        const annotationProperty = this.#isAnnotationPropertyTerm(
          currentQuad.subject,
          selectedCategory,
        );
        const recoveredDataDomain =
          annotationProperty &&
          (nativeRoles?.includes("data") ||
            (this.#configuration.parsingMode === "compatible" &&
              this.#rdfReconstructionPolicy.recoversDatatypePropertyRanges &&
              currentQuad.subject.termType === "NamedNode" &&
              this.#outgoing(currentQuad.subject, RDFS_VOCABULARY.range).some(
                ({ object }) =>
                  object.termType === "BlankNode" &&
                  this.#isDataRangeTerm(object),
              )));
        if (
          javaRoles?.object &&
          (!implicitAnnotationDomain ||
            this.#javaRangeEvidence.existentials?.has(
              currentQuad.subject.value,
            ))
        ) {
          axiom = this.#dataFactory.getOWLObjectPropertyDomainAxiom(
            this.#dataFactory.getOWLObjectProperty(
              this.#iri.create(currentQuad.subject.value),
            ),
            await this.#propertyDomainClass(currentQuad.object),
          );
        } else if (
          (implicitAnnotationDomain || annotationProperty) &&
          !this.#javaRangeEvidence?.existentials?.has(
            currentQuad.subject.value,
          ) &&
          !recoveredDataDomain
        ) {
          // Recognition and consumption are independent of whether the
          // caller requested publication of annotation axioms.
          if (javaRoles && !this.#configuration.loadAnnotationAxioms) {
            this.#consume(currentQuad);
            continue;
          }
          if (
            this.#configuration.parsingMode === "compatible" &&
            this.#rdfReconstructionPolicy
              .ignoresNonIriAnnotationPropertyBounds &&
            currentQuad.object.termType !== "NamedNode"
          ) {
            this.#consume(currentQuad);
            continue;
          }
          axiom = this.#dataFactory.getOWLAnnotationPropertyDomainAxiom(
            implicitAnnotationDomain
              ? this.#dataFactory.getOWLAnnotationProperty(
                  this.#iri.create(currentQuad.subject.value),
                )
              : this.#annotationProperty(currentQuad.subject),
            this.#iri.create(
              requireNamedNode(
                currentQuad.object,
                "An annotation property domain requires an IRI",
              ).value,
            ),
          );
        } else if (
          recoveredDataDomain ||
          (javaRoles
            ? javaRoles.data
            : this.#isDataPropertyTerm(currentQuad.subject, selectedCategory))
        ) {
          axiom = this.#dataFactory.getOWLDataPropertyDomainAxiom(
            recoveredDataDomain || javaRoles
              ? this.#dataFactory.getOWLDataProperty(
                  this.#iri.create(currentQuad.subject.value),
                )
              : this.#dataProperty(currentQuad.subject),
            await this.#propertyDomainClass(currentQuad.object),
          );
        } else if (
          !javaRoles &&
          this.#isObjectPropertyTerm(currentQuad.subject, selectedCategory)
        ) {
          axiom = this.#dataFactory.getOWLObjectPropertyDomainAxiom(
            await this.#objectPropertyExpression(currentQuad.subject, 0),
            await this.#classExpression(currentQuad.object, 0),
          );
        } else {
          continue;
        }
      } else if (
        predicate === RDFS_VOCABULARY.range &&
        this.#isJavaRdfTypeProperty(currentQuad.subject) &&
        currentQuad.object.termType === "NamedNode"
      ) {
        const property = this.#iri.create(currentQuad.subject.value);
        const range = this.#iri.create(currentQuad.object.value);
        if (
          this.#javaRdfTypeHasAnnotationRole &&
          !this.#javaRdfTypeLogicalRange
        ) {
          if (!this.#configuration.loadAnnotationAxioms) {
            this.#consume(currentQuad);
            continue;
          }
          axiom = this.#dataFactory.getOWLAnnotationPropertyRangeAxiom(
            this.#dataFactory.getOWLAnnotationProperty(property),
            range,
          );
        } else if (
          this.#javaRdfTypeLogicalRange
            ? this.#javaRdfTypeLogicalRange === "data"
            : this.#javaTypeDataRange(currentQuad.object)
        ) {
          axiom = this.#dataFactory.getOWLDataPropertyRangeAxiom(
            this.#dataFactory.getOWLDataProperty(property),
            this.#dataFactory.getOWLDatatype(range),
          );
        } else {
          axiom = this.#dataFactory.getOWLObjectPropertyRangeAxiom(
            this.#dataFactory.getOWLObjectProperty(property),
            this.#dataFactory.getOWLClass(range),
          );
        }
      } else if (predicate === RDFS_VOCABULARY.range) {
        const replayed =
          currentQuad.object.termType === "NamedNode"
            ? this.#javaTypeLinkRoles?.namedRanges
                .get(currentQuad.subject.value)
                ?.get(currentQuad.object.value)
            : undefined;
        const fixedRange =
          replayed ??
          this.#javaNamedRangeRole(
            currentQuad.object,
            currentQuad.subject.value,
            {
              data: this.#javaRangeEvidence?.existentials?.has(
                currentQuad.subject.value,
              ),
              object: this.#javaRangeEvidence?.linkedRanges?.has(
                currentQuad.subject.value,
              ),
            },
          );
        const anonymousRange =
          this.#javaRangeEvidence && currentQuad.object.termType === "BlankNode"
            ? this.#categoryForRange(
                currentQuad.object,
                this.#propertyEvidenceIndex(),
              )
            : undefined;
        const dataProperty = this.#isDataPropertyTerm(
          currentQuad.subject,
          selectedCategory,
        );
        // With both declarations present, Java uses the annotation role for an
        // IRI range while retaining the object role for logical statements.
        const javaPunnedAnnotationRange =
          this.#configuration.parsingMode === "compatible" &&
          this.#rdfReconstructionPolicy.usesJavaResourcePropertyTyping &&
          currentQuad.subject.termType === "NamedNode" &&
          currentQuad.object.termType === "NamedNode" &&
          this.#knownRoles
            .get(OWL_VOCABULARY.ObjectProperty)
            .has(currentQuad.subject.value) &&
          this.#knownRoles
            .get(OWL_VOCABULARY.AnnotationProperty)
            .has(currentQuad.subject.value);
        const annotationProperty =
          javaPunnedAnnotationRange ||
          this.#isAnnotationPropertyTerm(currentQuad.subject, selectedCategory);
        const recoveredDatatypeRange =
          (currentQuad.object.termType === "BlankNode" &&
            this.#isJavaRdfTypeProperty(currentQuad.subject) &&
            this.#javaTypeLinkRoles?.data.has(currentQuad.subject.value) &&
            this.#javaTypeDataRange(currentQuad.object)) ||
          (!javaPunnedAnnotationRange &&
            this.#configuration.parsingMode === "compatible" &&
            this.#rdfReconstructionPolicy.recoversDatatypePropertyRanges &&
            currentQuad.subject.termType === "NamedNode" &&
            (this.#isObjectPropertyTerm(
              currentQuad.subject,
              selectedCategory,
            ) ||
              (annotationProperty &&
                currentQuad.object.termType === "BlankNode")) &&
            (fixedRange !== undefined
              ? fixedRange === "data"
              : anonymousRange === "data" ||
                this.#isDataRangeTerm(currentQuad.object)));
        if (annotationProperty && !recoveredDatatypeRange) {
          if (
            this.#javaAssertionObjectPropertyIris &&
            !this.#configuration.loadAnnotationAxioms
          ) {
            this.#consume(currentQuad);
            continue;
          }
          if (
            this.#configuration.parsingMode === "compatible" &&
            this.#rdfReconstructionPolicy
              .ignoresNonIriAnnotationPropertyBounds &&
            currentQuad.object.termType !== "NamedNode"
          ) {
            this.#consume(currentQuad);
            continue;
          }
          axiom = this.#dataFactory.getOWLAnnotationPropertyRangeAxiom(
            javaPunnedAnnotationRange
              ? this.#dataFactory.getOWLAnnotationProperty(
                  this.#iri.create(currentQuad.subject.value),
                )
              : this.#annotationProperty(currentQuad.subject),
            this.#iri.create(
              requireNamedNode(
                currentQuad.object,
                "An annotation property range requires an IRI",
              ).value,
            ),
          );
        } else if (
          dataProperty &&
          (fixedRange !== undefined
            ? fixedRange === "object"
            : anonymousRange === "object" ||
              this.#isKnownClassExpressionTerm(currentQuad.object))
        ) {
          const details = {
            property: currentQuad.subject.value,
            range: currentQuad.object.value,
          };
          if (this.#configuration.parsingMode !== "compatible") {
            throw new OWLSyntaxError(
              "An OWL class expression cannot be used as a data property range",
              details,
            );
          }
          axiom = this.#dataFactory.getOWLObjectPropertyRangeAxiom(
            this.#dataFactory.getOWLObjectProperty(
              this.#iri.create(currentQuad.subject.value),
            ),
            fixedRange === "object"
              ? this.#dataFactory.getOWLClass(
                  this.#iri.create(currentQuad.object.value),
                )
              : await this.#classExpression(currentQuad.object, 0),
          );
          if (this.#configuration.collectWarnings)
            warnClassRange(this.#diagnostics, details);
        } else if (dataProperty || recoveredDatatypeRange) {
          axiom = this.#dataFactory.getOWLDataPropertyRangeAxiom(
            dataProperty
              ? this.#dataProperty(currentQuad.subject)
              : this.#dataFactory.getOWLDataProperty(
                  this.#iri.create(currentQuad.subject.value),
                ),
            fixedRange === "data"
              ? this.#dataFactory.getOWLDatatype(
                  this.#iri.create(currentQuad.object.value),
                )
              : await this.#dataRange(currentQuad.object, 0),
          );
        } else if (
          this.#isObjectPropertyTerm(currentQuad.subject, selectedCategory)
        ) {
          axiom = this.#dataFactory.getOWLObjectPropertyRangeAxiom(
            await this.#objectPropertyExpression(currentQuad.subject, 0),
            fixedRange === "object"
              ? this.#dataFactory.getOWLClass(
                  this.#iri.create(currentQuad.object.value),
                )
              : await this.#classExpression(currentQuad.object, 0),
          );
        } else {
          continue;
        }
      } else if (
        predicate === OWL_VOCABULARY.inverseOf &&
        currentQuad.subject.termType === "NamedNode" &&
        (!this.#javaAssertionObjectPropertyIris ||
          SUBJECT_TERM_TYPES.has(currentQuad.object.termType)) &&
        (this.#isObjectPropertyTerm(currentQuad.subject) ||
          this.#hasJavaLogicalPair(currentQuad.subject))
      ) {
        // Java processes inverse-property axioms after its annotation pass.
        if (
          this.#configuration.parsingMode !== "preserve" &&
          this.#rdfReconstructionPolicy.defersInverseAxiomsPastAnnotations
        ) {
          groups = [];
        }
        axiom = this.#dataFactory.getOWLInverseObjectPropertiesAxiom(
          await this.#objectPropertyExpression(currentQuad.subject, 0),
          this.#javaAssertionObjectPropertyIris
            ? await this.#objectPropertyExpressionForAxiom(
                currentQuad.object,
                0,
              )
            : await this.#objectPropertyExpression(currentQuad.object, 0),
        );
      } else {
        continue;
      }
      if (this.#javaRangeEvidence && predicate === RDFS_VOCABULARY.range) {
        // Keep the actual logical result, including rdf:type's separate
        // dispatch and anonymous ranges, for later property handlers.
        if (axiom.kind === OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM)
          this.#recordJavaLogicalRole(currentQuad.subject, "data");
        else if (axiom.kind === OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM)
          this.#recordJavaLogicalRole(currentQuad.subject, "object");
      }
      const repeated =
        this.#repeatedClassExpressionReificationsFor(currentQuad);
      groups ??= await this.#axiomAnnotationGroups(currentQuad);
      if (repeated)
        await this.#appendRepeatedClassExpressionAnnotationGroups(
          currentQuad,
          repeated,
          groups,
        );
      this.#addAxiomWithAnnotationGroups(axiom, groups);
      this.#consume(currentQuad);
    }

    const characteristicMethods = new Map([
      [
        OWL_VOCABULARY.AsymmetricProperty,
        "getOWLAsymmetricObjectPropertyAxiom",
      ],
      [
        OWL_VOCABULARY.InverseFunctionalProperty,
        "getOWLInverseFunctionalObjectPropertyAxiom",
      ],
      [
        OWL_VOCABULARY.IrreflexiveProperty,
        "getOWLIrreflexiveObjectPropertyAxiom",
      ],
      [OWL_VOCABULARY.ReflexiveProperty, "getOWLReflexiveObjectPropertyAxiom"],
      [OWL_VOCABULARY.SymmetricProperty, "getOWLSymmetricObjectPropertyAxiom"],
      [
        OWL_VOCABULARY.TransitiveProperty,
        "getOWLTransitiveObjectPropertyAxiom",
      ],
    ]);
    for (const currentQuad of this.#read.indexedQuads({
      predicates: TYPE_PREDICATES,
    })) {
      const yielded = this.#execution.cooperate();
      if (yielded) await yielded;
      if (currentQuad.object.termType !== "NamedNode") {
        continue;
      }
      if (
        currentQuad.object.value !== OWL_VOCABULARY.FunctionalProperty &&
        !characteristicMethods.has(currentQuad.object.value)
      )
        continue;
      let axiom;
      const term = currentQuad.subject;
      const javaRoles =
        currentQuad.object.value === OWL_VOCABULARY.FunctionalProperty
          ? this.#javaPropertyAxiomRoles(currentQuad)
          : undefined;
      const dualFunctional = Boolean(javaRoles?.data && javaRoles.object);
      const unresolved = javaRoles && !javaRoles.data && !javaRoles.object;
      const groups = await this.#axiomAnnotationGroups(
        currentQuad,
        dualFunctional || unresolved,
      );
      // Reification consumes its payload before the base handler runs.
      // An unresolved functional type itself stays in the RDF metadata.
      if (unresolved) continue;
      if (currentQuad.object.value === OWL_VOCABULARY.FunctionalProperty) {
        if (dualFunctional) {
          const iri = this.#iri.create(term.value);
          // Reification belongs to the object reading alone.
          this.#transaction.addAxiom(
            this.#dataFactory.getOWLFunctionalDataPropertyAxiom(
              this.#dataFactory.getOWLDataProperty(iri),
            ),
          );
          this.#addAxiomWithAnnotationGroups(
            this.#dataFactory.getOWLFunctionalObjectPropertyAxiom(
              this.#dataFactory.getOWLObjectProperty(iri),
            ),
            groups,
          );
          this.#consume(currentQuad);
          continue;
        }
        const selectedCategory = this.#preservedUniqueCategory(
          [currentQuad.subject],
          ["data", "object"],
        );
        axiom = (
          javaRoles
            ? javaRoles.data
            : this.#isDataPropertyTerm(currentQuad.subject, selectedCategory)
        )
          ? this.#dataFactory.getOWLFunctionalDataPropertyAxiom(
              javaRoles
                ? this.#dataFactory.getOWLDataProperty(
                    this.#iri.create(term.value),
                  )
                : this.#dataProperty(currentQuad.subject),
            )
          : this.#dataFactory.getOWLFunctionalObjectPropertyAxiom(
              await this.#objectPropertyExpressionForAxiom(
                currentQuad.subject,
                0,
              ),
            );
      } else {
        const method = characteristicMethods.get(currentQuad.object.value);
        if (!method) {
          continue;
        }
        // A property characteristic is an axiom, so it uses the
        // recovery-capable entry point: in compatible mode a property punned
        // into another category is still honoured for this one axiom and the
        // reuse is recorded, rather than the whole document being rejected.
        axiom = this.#dataFactory[method](
          await this.#objectPropertyExpressionForAxiom(currentQuad.subject, 0),
        );
      }
      this.#addAxiomWithAnnotationGroups(axiom, groups);
      this.#consume(currentQuad);
    }
  }

  async #readNaryAxioms() {
    for (const currentQuad of this.#read.indexedQuads({
      predicates: TYPE_PREDICATES,
    })) {
      const yielded = this.#execution.cooperate();
      if (yielded) await yielded;
      if (currentQuad.object.termType !== "NamedNode") {
        continue;
      }
      if (currentQuad.object.value === OWL_VOCABULARY.AllDisjointClasses) {
        const membersQuad = this.#exactlyOne(
          currentQuad.subject,
          OWL_VOCABULARY.members,
        );
        const members = await this.#rdfList(membersQuad, (item) =>
          this.#classExpression(item, 0),
        );
        this.#requireListArity(members, 2, OWL_VOCABULARY.members);
        const annotations = [
          ...(await this.#axiomAnnotations(currentQuad)),
          ...(await this.#axiomAnnotations(membersQuad)),
          ...(await this.#nodeAnnotations(currentQuad.subject, 0)),
        ];
        this.#transaction.addAxiom(
          this.#dataFactory.getOWLDisjointClassesAxiom(members, annotations),
        );
        this.#consume(currentQuad);
        this.#consume(membersQuad);
      } else if (
        currentQuad.object.value === OWL_VOCABULARY.AllDisjointProperties
      ) {
        const membersQuad = this.#exactlyOne(
          currentQuad.subject,
          OWL_VOCABULARY.members,
        );
        const memberTerms = await this.#rdfList(membersQuad, (item) => item);
        this.#requireListArity(memberTerms, 2, OWL_VOCABULARY.members);
        const annotations = [
          ...(await this.#axiomAnnotations(currentQuad)),
          ...(await this.#axiomAnnotations(membersQuad)),
          ...(await this.#nodeAnnotations(currentQuad.subject, 0)),
        ];
        // The native n-ary reader selects a role from the first RDF list
        // member before converting the remaining operands to a structural set.
        const javaList = this.#javaAssertionObjectPropertyIris;
        const selectedCategory = javaList
          ? this.#javaHasLogicalRole(memberTerms[0], "object")
            ? "object"
            : "data"
          : this.#preservedUniqueCategory(memberTerms, ["data", "object"]);
        if (javaList) {
          for (const term of memberTerms)
            this.#recordJavaLogicalRole(term, selectedCategory);
        }
        if (
          memberTerms.every((term) =>
            this.#isDataPropertyTerm(term, selectedCategory),
          )
        ) {
          this.#transaction.addAxiom(
            this.#dataFactory.getOWLDisjointDataPropertiesAxiom(
              memberTerms.map((term) =>
                javaList && selectedCategory === "data"
                  ? this.#javaListDataProperty(term)
                  : this.#dataProperty(term),
              ),
              annotations,
            ),
          );
        } else {
          this.#transaction.addAxiom(
            this.#dataFactory.getOWLDisjointObjectPropertiesAxiom(
              await Promise.all(
                memberTerms.map((term) =>
                  javaList && selectedCategory === "object"
                    ? this.#objectPropertyExpressionForAxiom(term, 0)
                    : this.#objectPropertyExpression(term, 0),
                ),
              ),
              annotations,
            ),
          );
        }
        this.#consume(currentQuad);
        this.#consume(membersQuad);
      }
    }
  }

  // The Java list decoder reads each member's resource identifier as a
  // data property locally. Only an unclaimed inverse remains a separate axiom.
  #javaListDataProperty(term) {
    this.#execution.checkEach();
    if (term.termType !== "BlankNode")
      return this.#dataPropertyForAxiom(term, true);
    const key = termKey(term);
    if (
      this.#objectPropertyExpressionCache.get(key)?.kind ===
      OWLObjectKind.OBJECT_INVERSE_OF
    )
      (this.#javaListInverses ??= new Set()).add(key);
    return this.#dataFactory.getOWLDataProperty(
      this.#javaBlankPropertyIri(term),
    );
  }

  #javaBlankPropertyIri(term) {
    const local = documentBlankNodeName(term);
    const id = local?.generated
      ? `_:genid${this.#documentScope.slice(this.#documentScope.lastIndexOf(":") + 1)}_${local.name}`
      : `_:genid-nodeid-${(local?.nodeID ?? "_:" + (local?.name ?? term.value)).replaceAll("genid", "")}`;
    return this.#iri.create(id);
  }

  // Assertion roles are local to the value. Resource assertions on a
  // logical pair use the object role, while a declared annotation role
  // takes precedence for literal values, including when annotations are off.
  #javaAssertionRole(quad) {
    if (!this.#javaAssertionObjectPropertyIris) return undefined;
    const { predicate, object } = quad;
    if (predicate.value === RDF_VOCABULARY.type)
      return this.#javaLiteralRdfTypeRole(quad);
    if (
      predicate.value === OWL_VOCABULARY.sameAs ||
      predicate.value === OWL_VOCABULARY.differentFrom
    )
      return undefined;
    if (this.#hasJavaLogicalPair(predicate)) {
      if (object.termType !== "Literal") return "object";
      return this.#javaPunnedPropertyRoles
        .get(predicate.value)
        .includes("annotation")
        ? "annotation"
        : "data";
    }
    if (object.termType !== "Literal")
      return (this.#dataPropertyIris.has(predicate.value) ||
        this.#localJavaDataRange(predicate)) &&
        !this.#javaAssertionObjectPropertyIris.has(predicate.value)
        ? "annotation"
        : undefined;
    if (predicate.value === OWL_VOCABULARY.inverseOf) return "annotation";
    if (
      this.#javaPunnedPropertyRoles
        ?.get(predicate.value)
        ?.includes("annotation")
    )
      return "annotation";
    return (this.#javaGenericDataProperties?.has(predicate.value) ||
      this.#javaRangeEvidence?.existentials?.has(predicate.value) ||
      this.#javaRangeEvidence?.properties.has(predicate.value)) &&
      !this.#annotationPropertyIris.has(predicate.value)
      ? "data"
      : undefined;
  }

  async #readKeysAndAssertions() {
    await this.#readKeys();
    await this.#readDifferentIndividuals();
    await this.#readNegativeAssertions();

    // Compatible recovery can interpret any remaining predicate as an
    // assertion. Walk provider order and test packed marks before decoding.
    const assertions = this.#consumedRows
      ? this.#read.unconsumedQuads(this.#consumedRows, CHECK_INTERVAL)
      : this.#read.quads;
    const unclaimedTypes = [];
    await this.#readAssertions(assertions, unclaimedTypes);
    return unclaimedTypes;
  }

  // An owl:Annotation can be visited before its owning assertion. Resolve
  // remaining Java resource types only after all owners could claim them.
  async #readAssertions(assertions, unclaimedTypes) {
    for (const currentQuad of assertions) {
      const yielded = currentQuad
        ? this.#execution.cooperate()
        : this.#execution.cooperateBatch();
      if (yielded) await yielded;
      if (!currentQuad) continue;
      if (
        (!this.#consumedRows || !unclaimedTypes) &&
        this.#isConsumed(currentQuad)
      ) {
        continue;
      }
      const predicate = currentQuad.predicate.value;
      // Named references stay named in the Java expression reader. Their
      // resource slots do not become assertions or unparsed triples. Leave
      // blank-node expression ownership and orphan diagnostics to their readers.
      const reifiedOperand =
        this.#javaAssertionObjectPropertyIris &&
        (predicate === OWL_VOCABULARY.onClass ||
          predicate === OWL_VOCABULARY.onDataRange) &&
        this.#javaAssertionObjectPropertyIris.has(predicate) &&
        this.#hasJavaReifier(currentQuad);
      if (
        this.#javaAssertionObjectPropertyIris &&
        currentQuad.subject.termType === "NamedNode" &&
        !reifiedOperand &&
        ((JAVA_RESTRICTION_OPERANDS.has(predicate) &&
          SUBJECT_TERM_TYPES.has(currentQuad.object.termType)) ||
          (predicate === RDF_VOCABULARY.type &&
            currentQuad.object.termType === "NamedNode" &&
            currentQuad.object.value === OWL_VOCABULARY.Restriction))
      ) {
        if (this.#reificationNodes.size)
          await this.#axiomAnnotationGroups(currentQuad, true);
        this.#consume(currentQuad);
        continue;
      }
      if (
        !unclaimedTypes &&
        this.#javaAnnotationSources.has(this.#termIndexKey(currentQuad.subject))
      ) {
        this.#consume(currentQuad);
        continue;
      }
      // Reification payload belongs to its original owner even if that owner
      // is encountered later. It must never become an assertion about the
      // reification blank node merely because the dataset order changed.
      if (
        unclaimedTypes &&
        this.#reificationNodes.size &&
        this.#reificationNodes.has(this.#termIndexKey(currentQuad.subject))
      ) {
        if (!this.#isJavaRdfTypeProperty(currentQuad.predicate)) continue;
        const role = this.#javaAxiomTypeRole(currentQuad.object);
        if (
          role === "annotation" &&
          currentQuad.object.termType === "NamedNode"
        )
          unclaimedTypes.push(currentQuad);
        if (role !== "class" && role !== "deprecated") continue;
      }
      const javaRole = this.#javaAssertionRole(currentQuad);
      if (javaRole === "unparsed" || javaRole === "axiom-annotation") {
        // An unrecognized type on an axiom node remains visible as unparsed RDF.
        continue;
      }
      const selectedCategory =
        javaRole ??
        this.#preservedUniqueCategory(
          [currentQuad.predicate],
          currentQuad.object.termType === "Literal"
            ? ["annotation", "data"]
            : ["annotation", "object"],
          true,
        );
      const builtInAssertion = [
        RDF_VOCABULARY.type,
        OWL_VOCABULARY.sameAs,
        OWL_VOCABULARY.differentFrom,
      ].includes(predicate);
      const javaAnnotationFallback =
        this.#javaAssertionObjectPropertyIris &&
        javaRole === undefined &&
        currentQuad.object.termType !== "Literal" &&
        !this.#javaAssertionObjectPropertyIris.has(predicate) &&
        !this.#dataPropertyIris.has(predicate) &&
        ![RDF_NAMESPACE, RDFS_NAMESPACE, OWL_NAMESPACE, XSD_NAMESPACE].some(
          (namespace) => predicate.startsWith(namespace),
        ) &&
        !this.#isRdfAxiomNode(currentQuad.subject);
      const annotationAssertion =
        javaRole === "annotation" ||
        (!builtInAssertion &&
          (javaAnnotationFallback ||
            this.#isAnnotationPropertyTerm(
              currentQuad.predicate,
              selectedCategory,
            )));
      if (
        (predicate === RDF_VOCABULARY.type &&
          currentQuad.object.termType === "NamedNode" &&
          NON_ASSERTION_TYPES.has(currentQuad.object.value)) ||
        (!builtInAssertion &&
          !annotationAssertion &&
          !this.#isDataPropertyTerm(currentQuad.predicate, selectedCategory) &&
          !this.#isObjectPropertyTerm(currentQuad.predicate, selectedCategory))
      )
        continue;
      let groups = annotationAssertion
        ? undefined
        : reifiedOperand
          ? this.#axiomAnnotationGroups(currentQuad, true)
          : this.#axiomAnnotationGroupsNow(currentQuad);
      if (groups !== undefined && !Array.isArray(groups)) groups = await groups;
      let axiom;
      if (predicate === RDF_VOCABULARY.type && javaRole === undefined) {
        if (
          currentQuad.object.termType === "NamedNode" &&
          [
            OWL_VOCABULARY.DeprecatedClass,
            OWL_VOCABULARY.DeprecatedProperty,
          ].includes(currentQuad.object.value)
        ) {
          const javaAxiom =
            this.#retainsJavaLiteralRdfType() &&
            this.#isRdfAxiomNode(currentQuad.subject);
          if (javaAxiom && !this.#configuration.loadAnnotationAxioms) {
            this.#consume(currentQuad);
            continue;
          }
          axiom = this.#dataFactory.getOWLAnnotationAssertionAxiom(
            this.#dataFactory.getOWLAnnotationProperty(
              this.#iri.create(OWL_VOCABULARY.deprecated),
            ),
            javaAxiom
              ? this.#annotationSubject(currentQuad.subject)
              : this.#iri.create(
                  requireNamedNode(
                    currentQuad.subject,
                    "OWL deprecated entity markers require an IRI subject",
                  ).value,
                ),
            this.#dataFactory.getOWLLiteral(
              "true",
              this.#iri.create(`${XSD_NAMESPACE}boolean`),
            ),
          );
        } else if (
          currentQuad.object.termType === "NamedNode" &&
          NON_ASSERTION_TYPES.has(currentQuad.object.value)
        ) {
          continue;
        } else {
          axiom = this.#dataFactory.getOWLClassAssertionAxiom(
            this.#retainsJavaLiteralRdfType() &&
              currentQuad.object.termType === "NamedNode" &&
              this.#isDataRangeTerm(currentQuad.object)
              ? this.#dataFactory.getOWLClass(
                  this.#iri.create(currentQuad.object.value),
                )
              : await this.#classExpression(currentQuad.object, 0),
            this.#individual(currentQuad.subject),
          );
        }
      } else if (predicate === OWL_VOCABULARY.sameAs) {
        axiom = this.#dataFactory.getOWLSameIndividualAxiom([
          this.#individual(currentQuad.subject),
          this.#individual(currentQuad.object),
        ]);
      } else if (predicate === OWL_VOCABULARY.differentFrom) {
        axiom = this.#dataFactory.getOWLDifferentIndividualsAxiom([
          this.#individual(currentQuad.subject),
          this.#individual(currentQuad.object),
        ]);
      } else if (annotationAssertion) {
        this.#consume(currentQuad);
        if (!this.#configuration.loadAnnotationAxioms) {
          continue;
        }
        groups = this.#axiomAnnotationGroupsNow(currentQuad);
        if (!Array.isArray(groups)) groups = await groups;
        const property =
          javaAnnotationFallback || javaRole === "annotation"
            ? this.#dataFactory.getOWLAnnotationProperty(
                this.#iri.create(predicate),
              )
            : this.#annotationProperty(currentQuad.predicate);
        axiom = this.#dataFactory.getOWLAnnotationAssertionAxiom(
          property,
          this.#annotationSubject(currentQuad.subject),
          this.#annotationValue(currentQuad.object),
        );
      } else if (
        this.#isObjectPropertyTerm(currentQuad.predicate, selectedCategory)
      ) {
        if (currentQuad.object.termType === "Literal") {
          // An object property assertion cannot take a literal object, so this
          // graph is OWL Full. Unlike a category conflict there is no competing
          // logical reading to prefer: the object-property reading is
          // impossible, so the choice is between preserving the statement as an
          // annotation and discarding it. Strict discards; compatible preserves
          // it and records the recovery.
          if (this.#configuration.parsingMode !== "compatible") {
            throw new OWLSyntaxError(
              "An object property assertion requires an individual object",
              {
                object: currentQuad.object.value,
                predicate: currentQuad.predicate.value,
                subject: currentQuad.subject.value,
              },
            );
          }
          if (this.#configuration.collectWarnings) {
            this.#diagnostics.push({
              code: "RDF_OWL_FULL_OBJECT_PROPERTY_LITERAL",
              message:
                "An object property was asserted with a literal object and was recovered as an annotation",
              object: currentQuad.object.value,
              predicate: currentQuad.predicate.value,
              severity: "warning",
              subject: currentQuad.subject.value,
            });
          }
          this.#consume(currentQuad);
          if (!this.#configuration.loadAnnotationAxioms) {
            continue;
          }
          this.#transaction.addAxiom(
            this.#dataFactory.getOWLAnnotationAssertionAxiom(
              this.#dataFactory.getOWLAnnotationProperty(
                this.#iri.create(currentQuad.predicate.value),
              ),
              this.#annotationSubject(currentQuad.subject),
              this.#annotationValue(currentQuad.object),
              groups.flat(),
            ),
          );
          continue;
        }
        axiom = this.#dataFactory.getOWLObjectPropertyAssertionAxiom(
          await this.#objectPropertyExpression(currentQuad.predicate, 0),
          this.#individual(currentQuad.subject),
          this.#individual(currentQuad.object),
        );
      } else if (
        this.#isDataPropertyTerm(currentQuad.predicate, selectedCategory)
      ) {
        axiom = this.#dataFactory.getOWLDataPropertyAssertionAxiom(
          javaRole === "data"
            ? this.#dataFactory.getOWLDataProperty(this.#iri.create(predicate))
            : this.#dataProperty(currentQuad.predicate),
          this.#individual(currentQuad.subject),
          this.#literal(currentQuad.object),
        );
      } else {
        continue;
      }
      this.#addAxiomWithAnnotationGroups(axiom, groups);
      this.#consume(currentQuad);
    }
  }

  // The OWL 2 Structural Specification's typing constraints forbid an IRI being
  // declared in more than one property category: no IRI is declared "to be both
  // object and data, object and annotation, or data and annotation property".
  // Strict mode therefore rejects such a document.
  //
  // Compatible mode explicitly does not claim OWL 2 DL conformance, so it
  // resolves the conflict rather than rejecting the ontology. Resolution is
  // mandatory, not cosmetic: the category predicates are independent, so an IRI
  // left in two sets makes two of them report true and the effective category
  // would depend on which predicate a code path happens to evaluate first.
  // Removing the losing categories keeps the sets mutually exclusive.
  //
  // Resolution asks the ontology before it consults a table. See ADR 0005.
  //
  //   1. Direct evidence about the property. `rdfs:range` decides: a datatype or
  //      `rdfs:Literal` range is only meaningful for a data property, a class
  //      range only for an object property. It outranks a characteristic that
  //      disagrees, being the author's most direct statement of what the
  //      property relates.
  //   2. Evidence inferred by bounded propagation across `rdfs:subPropertyOf`
  //      and `owl:equivalentProperty` to a property declared in exactly one
  //      category. This is syntactic traversal of two relations, deliberately
  //      not DL reasoning - entailment closure is a different undertaking, and
  //      the corpus register already treats reasoner-derived axioms as an
  //      expected difference class.
  //   3. The fixed precedence data > object > annotation, as a deterministic
  //      fallback when the ontology offers nothing. Object and data properties
  //      carry logical meaning where OWL 2 annotation properties are explicitly
  //      non-logical, so a logical category preserves more of the semantics.
  //
  // A fixed precedence alone was tried first and rejected: every punned property
  // in the pinned corpus declares `rdfs:range rdfs:Literal`, and any rule that
  // ignores that discards the author's own statement. Resolution by document
  // order was rejected outright - RDF is an unordered graph, so it answers
  // differently for the same ontology depending on how it was serialised.
  //
  // Scope is the document. The import closure is best-effort - a missing import
  // is a diagnostic, not a failure - so consulting it would make the rendering
  // depend on what the network returned, reintroducing by another route the
  // environment-dependence that document order was rejected for. Strict-mode
  // conformance is a separate question and keeps the specification's scope.
  #resolvePropertyCategoryPunning() {
    // Preservation retains every authored category. Dispatch must prove the
    // role of each use; the compatible-mode precedence policy is inapplicable.
    if (this.#configuration.parsingMode === "preserve") return;
    const categorySets = new Map([
      ["annotation", this.#annotationPropertyIris],
      ["data", this.#dataPropertyIris],
      ["object", this.#objectPropertyIris],
    ]);
    return resolvePropertyCategories({
      categorySets,
      configuration: this.#configuration,
      diagnostics: this.#diagnostics,
      execution: this.#execution,
      preferAnnotation:
        this.#rdfReconstructionPolicy.prefersAnnotationForDataPropertyPunning,
      getIndex: () => this.#propertyEvidenceIndex(),
      categoryFromRanges: (iri, index, permitted) =>
        this.#categoryFromRanges(iri, index, permitted),
      apply: (iri, categories, resolvedCategory) => {
        if (this.#rdfReconstructionPolicy.usesJavaResourcePropertyTyping) {
          (this.#javaPunnedPropertyRoles ??= new Map()).set(iri, categories);
        }
        for (const name of categories) {
          if (name !== resolvedCategory) categorySets.get(name).delete(iri);
        }
      },
    });
  }

  // OWL entities need not have Declaration axioms. When an undeclared property
  // is connected by subPropertyOf or equivalentProperty to a property whose
  // category is known, that relation provides enough syntactic evidence to
  // classify it before anonymous restrictions are reconstructed. This bounded
  // propagation changes only the interpreter's category index: it must not
  // manufacture a Declaration axiom that was absent from the RDF graph.
  async #inferImplicitPropertyCategories() {
    let changed = false;
    const categories = [
      this.#annotationPropertyIris,
      this.#dataPropertyIris,
      this.#objectPropertyIris,
    ];
    const relatedByIri = new Map();
    const supportsEquivalenceInference =
      this.#configuration.parsingMode !== "compatible" ||
      !this.#rdfReconstructionPolicy.usesJavaResourcePropertyTyping;
    const relate = (left, right) => {
      if (!relatedByIri.has(left)) {
        relatedByIri.set(left, new Set());
      }
      relatedByIri.get(left).add(right);
    };
    for (const quad of this.#read.indexedQuads({
      predicates: supportsEquivalenceInference
        ? [RDFS_VOCABULARY.subPropertyOf, OWL_VOCABULARY.equivalentProperty]
        : [RDFS_VOCABULARY.subPropertyOf],
    })) {
      const yielded = this.#execution.cooperate();
      if (yielded) await yielded;
      if (
        quad.subject.termType !== "NamedNode" ||
        quad.object.termType !== "NamedNode"
      ) {
        continue;
      }
      relate(quad.subject.value, quad.object.value);
      relate(quad.object.value, quad.subject.value);
    }

    // Classify whole connected components in linear time. A component seeded
    // by conflicting categories is intentionally left unresolved: choosing a
    // category by traversal order would make semantics depend on serialization.
    const visited = new Set();
    for (const start of relatedByIri.keys()) {
      if (visited.has(start)) {
        continue;
      }
      const component = [start];
      visited.add(start);
      for (let cursor = 0; cursor < component.length; cursor++) {
        const current = component[cursor];
        for (const related of relatedByIri.get(current) ?? []) {
          const yielded = this.#execution.cooperate();
          if (yielded) await yielded;
          if (!visited.has(related)) {
            visited.add(related);
            component.push(related);
          }
        }
      }

      if (this.#configuration.parsingMode === "preserve") {
        // Component membership is fixed for this document. Keep it separate
        // from the category, whose supporting proofs can change on each pass.
        this.#propertyComponents ??= new Map();
        if (!this.#propertyComponents.has(start)) {
          for (const name of component) {
            this.#execution.checkEach();
            this.#propertyComponents.set(name, component);
          }
        }
        if (this.#selectPropertyComponent(component)?.changed) changed = true;
        continue;
      }
      const seededCategories = categories.filter((values) =>
        component.some((iri) => values.has(iri)),
      );
      if (seededCategories.length === 1) {
        for (const iri of component) {
          seededCategories[0].add(iri);
        }
      }
    }
    return changed;
  }

  // Both the initial pass and an awakened restriction must consult all
  // members. A single mixed or annotation seed can prevent a transfer.
  #selectPropertyComponent(component, batch) {
    const rule = `${this.#roleProofScope}|property-component|${[...component].sort().join("\u0000")}`;
    if (!this.#beginRoleRule(rule)) return;
    const seeded = [];
    for (const type of [
      OWL_VOCABULARY.AnnotationProperty,
      OWL_VOCABULARY.DatatypeProperty,
      OWL_VOCABULARY.ObjectProperty,
    ]) {
      const premises = [];
      for (const value of component) {
        this.#execution.checkEach();
        premises.push(
          ...this.#premisesFor({ termType: "NamedNode", value }, type, rule),
        );
      }
      if (premises.length) seeded.push({ type, premises });
    }
    let changed = false;
    if (seeded.length === 1) {
      const { type, premises } = seeded[0];
      for (const value of component) {
        this.#execution.checkEach();
        if (
          this.#recordDiscoveredRole(
            { termType: "NamedNode", value },
            type,
            premises,
          )
        )
          changed = true;
      }
    }
    return {
      changed,
      outputs: this.#finishRoleRule(rule, undefined, undefined, batch),
    };
  }

  async #inferCompatiblePropertyUses() {
    if (this.#configuration.parsingMode !== "compatible") return;
    let changed = false;
    const markObject = (term) => {
      if (this.#javaRangeEvidence && term.termType === "NamedNode")
        (this.#javaRangeEvidence.objectUses ??= new Set()).add(term.value);
      if (
        term.termType !== "NamedNode" ||
        this.#propertyCategories(term.value).length
      )
        return;
      this.#objectPropertyIris.add(term.value);
      changed = true;
    };
    // Inverse links and object-only characteristics constrain their properties.
    // Seed all such uses before connected-property propagation and axiom parsing,
    // so an earlier domain/range cannot be lost merely due to traversal order.
    for (const quad of this.#read.indexedQuads({
      predicates: [OWL_VOCABULARY.inverseOf],
      typeValues: OBJECT_ONLY_CHARACTERISTICS,
      interval: 1,
    })) {
      if (!quad) {
        const yielded = this.#execution.cooperate();
        if (yielded) await yielded;
        continue;
      }
      if (quad.predicate.value === OWL_VOCABULARY.inverseOf) {
        if (
          this.#rdfReconstructionPolicy.usesJavaResourcePropertyTyping &&
          !SUBJECT_TERM_TYPES.has(quad.object.termType)
        )
          continue;
        markObject(quad.subject);
        markObject(quad.object);
      } else if (
        quad.predicate.value === RDF_VOCABULARY.type &&
        quad.object.termType === "NamedNode" &&
        OBJECT_ONLY_CHARACTERISTICS.has(quad.object.value)
      ) {
        markObject(quad.subject);
      }
    }
    return changed;
  }

  // OWL 2 Mapping to RDF Graphs admits an annotation assertion only where the
  // predicate is a declared annotation property, so a document that annotates
  // with an undeclared one leaves triples matching no pattern. Strict mode is
  // right to reject them; compatible mode recovers.
  //
  // Literal objects and the unambiguous named-entity cases below are recovered.
  // Java also preserves orphan literal facets as annotations on anonymous
  // subjects; normative recovery does not invent that disconnected structure.
  //
  // Real vocabularies rely on this: `spatial.rdf` annotates sixteen properties
  // and a class with `vs:term_status` while declaring no annotation property at
  // all, so without the recovery it renders with no annotations whatsoever.
  #recoverUndeclaredAnnotation(quad) {
    if (
      this.#configuration.parsingMode !== "compatible" ||
      !this.#configuration.loadAnnotationAxioms ||
      (quad.subject.termType !== "NamedNode" &&
        !(
          quad.subject.termType === "BlankNode" &&
          this.#rdfReconstructionPolicy.recoversAnonymousUndeclaredAnnotations
        ))
    ) {
      return false;
    }
    // A literal object settles it on its own: no object property can hold one.
    // An IRI object is only recovered where the subject is a class or a
    // property, because an object property assertion there would have to pun
    // the subject into an individual and so change the ontology's structure. On
    // an individual subject the assertion is a real reading and the triple is
    // left alone rather than guessed at.
    if (
      quad.object.termType !== "Literal" &&
      !(
        quad.object.termType === "NamedNode" &&
        (this.#classIris.has(quad.subject.value) ||
          this.#annotationPropertyIris.has(quad.subject.value) ||
          this.#dataPropertyIris.has(quad.subject.value) ||
          this.#objectPropertyIris.has(quad.subject.value))
      )
    ) {
      return false;
    }
    const iri = quad.predicate.value;
    // The recovery invents a declaration, and the RDF, RDFS and OWL namespaces
    // are reserved: an IRI from them cannot be given a meaning the standard did
    // not give it. The built-in annotation properties are already declared and
    // never reach this path, so what is refused here is exactly the terms that
    // have no standard meaning to fall back on.
    if (
      iri.startsWith(RDF_NAMESPACE) ||
      iri.startsWith(RDFS_NAMESPACE) ||
      iri.startsWith(OWL_NAMESPACE)
    ) {
      return false;
    }
    // Recovering the first assertion declares the property, so asking only
    // whether it is declared would refuse every assertion after the first. The
    // recovered set is tracked separately for that reason: a property recovered
    // here stays eligible, while one the document genuinely declared does not
    // reach this path at all.
    if (
      !this.#recoveredAnnotationPropertyIris.has(iri) &&
      (this.#annotationPropertyIris.has(iri) ||
        this.#dataPropertyIris.has(iri) ||
        this.#objectPropertyIris.has(iri))
    ) {
      return false;
    }

    this.#recoveredAnnotationPropertyIris.add(iri);
    this.#annotationPropertyIris.add(iri);
    this.#transaction.addAxiom(
      this.#dataFactory.getOWLAnnotationAssertionAxiom(
        this.#dataFactory.getOWLAnnotationProperty(this.#iri.create(iri)),
        this.#annotationSubject(quad.subject),
        this.#annotationValue(quad.object),
      ),
    );
    this.#consume(quad);

    if (this.#configuration.collectWarnings)
      warnAnnotationFallback(this.#diagnostics, iri, quad.subject.value);
    return true;
  }

  async #accountForUnconsumedTriples() {
    if (
      this.#configuration.parsingMode === "preserve" &&
      this.#configuration.loadAnnotationAxioms
    ) {
      for (const [reifications, retained] of [
        [this.#axiomReifications, this.#retainedAxiomAnnotationBases],
        [this.#annotationReifications, this.#retainedAnnotationBases],
      ])
        for (const key of reifications.keys()) {
          if (!retained.has(key))
            throw new UnsupportedConstructError(
              "An RDF annotation has no retained owning axiom or annotation",
              { reason: "RDF_ANNOTATION_ANCHOR_UNSUPPORTED" },
            );
          {
            const yielded = this.#execution.cooperate();
            if (yielded) await yielded;
          }
        }
    }
    const pending = this.#consumedRows
      ? this.#read.unconsumedQuads(this.#consumedRows, CHECK_INTERVAL)
      : this.#read.quads;
    for (const currentQuad of pending) {
      const yielded = currentQuad
        ? this.#execution.cooperate()
        : this.#execution.cooperateBatch();
      if (yielded) await yielded;
      if (
        !currentQuad ||
        (!this.#consumedRows && this.#isConsumed(currentQuad))
      ) {
        continue;
      }
      if (this.#configuration.parsingMode !== "compatible") {
        throw new UnsupportedConstructError(
          "The RDF graph presented for OWL reconstruction contains an unconsumed statement",
          this.#unconsumedStatementDetails(currentQuad),
        );
      }
      const owlSignificant = this.#isOwlSignificant(currentQuad);
      if (
        (owlSignificant ||
          (currentQuad.subject.termType === "BlankNode" &&
            this.#rdfReconstructionPolicy
              .recoversAnonymousUndeclaredAnnotations)) &&
        this.#recoverUndeclaredAnnotation(currentQuad)
      ) {
        continue;
      }
      // Unlike optional warning text, loader metadata must retain every
      // unparsed statement, including literal datatype/language identity.
      this.#unparsedTriples.push(
        Object.freeze({
          subject: rdfTermDescriptor(currentQuad.subject),
          predicate: rdfTermDescriptor(currentQuad.predicate),
          object: rdfTermDescriptor(currentQuad.object),
        }),
      );
      if (this.#configuration.collectWarnings) {
        const details = this.#unconsumedStatementDetails(currentQuad);
        this.#diagnostics.push({
          code: owlSignificant
            ? "RDF_UNCONSUMED_OWL_TRIPLE"
            : "RDF_UNCONSUMED_TRIPLE",
          message:
            "An RDF statement could not be reconstructed and was ignored",
          severity: "warning",
          ...details,
        });
      }
    }
  }

  #unconsumedStatementDetails(currentQuad) {
    return statementDetails(
      this.#selectedGraph,
      this.#sourceLocationsByTriple,
      currentQuad,
    );
  }

  #isOwlSignificant({ subject, predicate, object }) {
    const property = (iri) =>
      this.#annotationPropertyIris.has(iri) ||
      this.#dataPropertyIris.has(iri) ||
      this.#objectPropertyIris.has(iri);
    return owlSignificant(
      subject,
      predicate.value,
      object,
      property(predicate.value),
      this.#classIris.has(subject.value) ||
        this.#datatypeIris.has(subject.value) ||
        this.#individualIris.has(subject.value) ||
        property(subject.value),
    );
  }

  async #readKeys() {
    for (const currentQuad of this.#read.indexedQuads({
      predicates: [OWL_VOCABULARY.hasKey],
    })) {
      const atKey = this.#execution.cooperate();
      if (atKey) await atKey;
      const propertyTerms = await this.#rdfList(currentQuad, (item) => item);
      if (
        this.#configuration.parsingMode !== "compatible" ||
        !this.#rdfReconstructionPolicy.allowsEmptyHasKey
      ) {
        this.#requireListArity(propertyTerms, 1, OWL_VOCABULARY.hasKey);
      }
      const objectProperties = [];
      const dataProperties = [];
      for (const term of propertyTerms) {
        const yielded = this.#execution.cooperate();
        if (yielded) await yielded;
        const selectedCategory = this.#preservedUniqueCategory(
          [term],
          ["data", "object"],
        );
        if (
          term.termType === "BlankNode" &&
          this.#javaListInverses?.has(termKey(term))
        ) {
          // A key reads the member's identifier without consuming its inverse.
          objectProperties.push(
            this.#dataFactory.getOWLObjectProperty(
              this.#javaBlankPropertyIri(term),
            ),
          );
        } else if (this.#isDataPropertyTerm(term, selectedCategory)) {
          dataProperties.push(this.#dataProperty(term));
        } else if (this.#isObjectPropertyTerm(term, selectedCategory)) {
          objectProperties.push(await this.#objectPropertyExpression(term, 0));
        } else if (
          this.#javaRangeEvidence &&
          term.termType === "NamedNode" &&
          !this.#annotationPropertyIris.has(term.value)
        ) {
          dataProperties.push(this.#dataPropertyForAxiom(term, true));
        } else {
          throw new OWLSyntaxError(
            "owl:hasKey members must be declared object or data properties",
            { property: term.value },
          );
        }
      }
      const owlClass = await this.#classExpression(currentQuad.subject, 0);
      const groups = await this.#axiomAnnotationGroups(currentQuad);
      this.#addAxiomWithAnnotationGroups(
        this.#dataFactory.getOWLHasKeyAxiom(
          owlClass,
          objectProperties,
          dataProperties,
        ),
        groups,
      );
      this.#consume(currentQuad);
    }
  }

  async #readDifferentIndividuals() {
    for (const currentQuad of this.#read.indexedQuads({
      typeValues: [OWL_VOCABULARY.AllDifferent],
    })) {
      if (currentQuad.object.termType !== "NamedNode") continue;
      const members = [
        ...this.#outgoing(currentQuad.subject, OWL_VOCABULARY.members),
        ...this.#outgoing(currentQuad.subject, OWL_VOCABULARY.distinctMembers),
      ];
      if (members.length !== 1) {
        throw new OWLSyntaxError(
          "owl:AllDifferent requires exactly one members collection",
          { observed: members.length },
        );
      }
      const memberQuad = members[0];
      const individuals = await this.#rdfList(memberQuad, (item) =>
        this.#individual(item),
      );
      this.#requireListArity(individuals, 2, memberQuad.predicate.value);
      const annotations = [
        ...(await this.#axiomAnnotations(currentQuad)),
        ...(await this.#axiomAnnotations(memberQuad)),
        ...(await this.#nodeAnnotations(currentQuad.subject, 0)),
      ];
      this.#transaction.addAxiom(
        this.#dataFactory.getOWLDifferentIndividualsAxiom(
          individuals,
          annotations,
        ),
      );
      this.#consume(currentQuad);
      this.#consume(memberQuad);
    }
  }

  async #readNegativeAssertions() {
    for (const currentQuad of this.#read.indexedQuads({
      typeValues: [OWL_VOCABULARY.NegativePropertyAssertion],
    })) {
      if (currentQuad.object.termType !== "NamedNode") continue;
      const source = this.#exactlyOne(
        currentQuad.subject,
        OWL_VOCABULARY.sourceIndividual,
      );
      const property = this.#exactlyOne(
        currentQuad.subject,
        OWL_VOCABULARY.assertionProperty,
      );
      const individualTargets = this.#outgoing(
        currentQuad.subject,
        OWL_VOCABULARY.targetIndividual,
      );
      const valueTargets = this.#outgoing(
        currentQuad.subject,
        OWL_VOCABULARY.targetValue,
      );
      if (individualTargets.length + valueTargets.length !== 1) {
        throw new OWLSyntaxError(
          "A negative property assertion requires exactly one target",
        );
      }
      const target = individualTargets[0] || valueTargets[0];
      const annotations = [
        ...(await this.#axiomAnnotations(currentQuad)),
        ...(await this.#nodeAnnotations(currentQuad.subject, 0)),
      ];
      const axiom = individualTargets.length
        ? this.#dataFactory.getOWLNegativeObjectPropertyAssertionAxiom(
            await this.#objectPropertyExpression(property.object, 0),
            this.#individual(source.object),
            this.#individual(target.object),
            annotations,
          )
        : this.#dataFactory.getOWLNegativeDataPropertyAssertionAxiom(
            this.#dataProperty(property.object),
            this.#individual(source.object),
            this.#literal(target.object),
            annotations,
          );
      this.#transaction.addAxiom(axiom);
      this.#consume(currentQuad);
      this.#consume(source);
      this.#consume(property);
      this.#consume(target);
    }
  }

  // Keep child references instead of copying descendant inverse keys into
  // every parent. Shared groups are consumed once by the first real owner.
  #usePreloadedInverses(key) {
    const group = this.#javaClassInverses?.get(key);
    if (!group?.length) return;
    if (this.#javaPreload) {
      this.#javaPreload.push(group);
      return;
    }
    const pending = [group];
    while (pending.length) {
      const current = pending.pop();
      for (const entry of current) {
        this.#execution.checkEach();
        if (Array.isArray(entry)) pending.push(entry);
        else (this.#javaInverseUses ??= new Set()).add(entry);
      }
      current.length = 0;
    }
  }

  async #classExpression(term, depth, recoverUnrecognized = false) {
    this.#checkExpressionDepth(depth);
    if (term.termType === "NamedNode") {
      if (
        !this.#scopedExpressions &&
        this.#isDataRangeTerm(term) &&
        !(
          this.#configuration.parsingMode === "preserve" &&
          this.#classIris.has(term.value)
        )
      ) {
        throw new OWLSyntaxError(
          "A datatype cannot be used as a class expression",
          {
            iri: term.value,
          },
        );
      }
      this.#classIris.add(term.value);
      this.#scopedExpressions?.structuralUse?.(term, "class");
      const value = this.#dataFactory.getOWLClass(this.#iri.create(term.value));
      return this.#scopedExpressions
        ? this.#execution.afterFactoryCall(value)
        : value;
    }
    if (term.termType !== "BlankNode") {
      throw new OWLSyntaxError("Invalid RDF term for an OWL class expression", {
        termType: term.termType,
      });
    }

    const key = termKey(term);
    if (this.#anonymousDataRangeNodes.has(key)) {
      throw new OWLSyntaxError(
        "An anonymous data range cannot be used as a class expression",
      );
    }
    if (this.#classExpressionCache.has(key)) {
      this.#checkScopedConstructorHit("classes", key, depth);
      const replay = this.#scopedExpressions?.reuseEffects?.("classes", term);
      if (replay) await replay;
      if (this.#javaClassInverses) this.#usePreloadedInverses(key);
      return this.#classExpressionCache.get(key);
    }
    const shared = this.#validatedConstructor("classes", key, depth);
    if (shared) return shared;
    if (this.#classExpressionStack.has(key)) {
      throw new OWLSyntaxError("Cyclic RDF class-expression structure");
    }
    const preparation =
      (!this.#scopedExpressions?.selectClass ||
        this.#scopedExpressions.canProve()) &&
      this.#read.ensurePrepared?.(term);
    if (preparation) await preparation;
    this.#classExpressionStack.add(key);
    const savedDepth = this.#beginScopedExpression(depth);
    const finishEffects = this.#scopedExpressions?.beginEffects?.(
      "classes",
      term,
    );
    const parent = this.#javaPreload;
    if (parent) this.#javaPreload = [];
    let completed;
    try {
      const select = this.#scopedExpressions?.selectClass;
      if (select) await this.#execution.cooperate();
      const selected = select?.(term);
      if (selected) this.#verifySelectedClassInputs(term, selected);
      const pattern = (predicate) =>
        select
          ? selected?.row?.predicate.value === predicate
            ? this.#javaSelectedField(term, selected.row)
            : undefined
          : this.#constructorOptional(term, predicate);
      const intersection = pattern(OWL_VOCABULARY.intersectionOf);
      const union = pattern(OWL_VOCABULARY.unionOf);
      const complement = pattern(OWL_VOCABULARY.complementOf);
      const oneOf = pattern(OWL_VOCABULARY.oneOf);
      const shapeCount = select
        ? Number(Boolean(selected))
        : [intersection, union, complement, oneOf].filter(Boolean).length +
          Number(
            this.#constructorOutgoing(term, OWL_VOCABULARY.onProperty).length >
              0 ||
              this.#constructorOutgoing(term, OWL_VOCABULARY.onProperties)
                .length > 0,
          );
      if ((select || recoverUnrecognized) && shapeCount === 0) {
        if (
          select &&
          this.#constructorOutgoing(term, OWL_VOCABULARY.onProperty).length ===
            0
        ) {
          const plural = this.#constructorOptional(
            term,
            OWL_VOCABULARY.onProperties,
          );
          if (plural) {
            // Java leaves the plural edge pending. Check its physical list
            // without claiming either the edge or the cells.
            const properties = await this.#rdfList(
              plural,
              (item) => {
                if (!SUBJECT_TERM_TYPES.has(item.termType))
                  throw new OWLSyntaxError(
                    "owl:onProperties requires resource list members",
                  );
                return item;
              },
              undefined,
              () => {},
            );
            this.#requireListArity(properties, 1, OWL_VOCABULARY.onProperties);
            this.#execution.check();
            this.#checkExpressionDepth(depth + 1);
          }
        }
        const iri = this.#iri.create(
          "http://org.semanticweb.owlapi/error#Error" + ++javaParseErrorNumber,
        );
        const recovered = this.#dataFactory.getOWLClass(iri);
        if (this.#scopedExpressions)
          await this.#execution.afterFactoryCall(recovered);
        this.#classExpressionCache.set(key, recovered);
        if (select) (this.#javaRecoveredClasses ??= new Set()).add(key);
        if (this.#scopedExpressions) this.#scopedExpressions.validated = false;
        completed = recovered;
        return recovered;
      }
      if (shapeCount !== 1) {
        throw new OWLSyntaxError(
          "An anonymous class expression must have exactly one recognized OWL shape",
          { nodeID: term.value },
        );
      }

      let expression;
      if (intersection || union) {
        const pattern = intersection || union;
        this.#consume(pattern);
        expression = await this.#objectBooleanClassList(pattern, depth + 1);
      } else if (complement) {
        this.#consume(complement);
        expression = this.#dataFactory.getOWLObjectComplementOf(
          await this.#classExpression(complement.object, depth + 1),
        );
      } else if (oneOf) {
        this.#consume(oneOf);
        const list = await this.#typedList(
          oneOf,
          (item) =>
            select && item.termType === "Literal"
              ? OMIT_TYPED_MEMBER
              : this.#typedIndividual(item),
          "individual",
          depth,
        );
        if (this.#configuration.parsingMode === "preserve")
          this.#requireListArity(list.members, 1, OWL_VOCABULARY.oneOf);
        expression =
          list.physicalCount === 0
            ? this.#dataFactory.getOWLClass(
                this.#iri.create(OWL_VOCABULARY.Nothing),
              )
            : await this.#projectExpressionList(
                list,
                "getOWLObjectOneOf",
                (members) => this.#dataFactory.getOWLObjectOneOf(members),
              );
      } else {
        expression = await this.#restriction(term, depth, selected);
      }
      if (this.#scopedExpressions)
        await this.#execution.afterFactoryCall(expression);
      this.#consumeConstructorTypes(term, [OWL_VOCABULARY.Class]);
      this.#classExpressionCache.set(key, expression);
      completed = expression;
      return expression;
    } finally {
      if (parent) {
        const group = this.#javaPreload;
        this.#javaPreload = parent;
        if (group.length) {
          (this.#javaClassInverses ??= new Map()).set(key, group);
          parent.push(group);
        }
      }
      if (this.#scopedExpressions)
        this.#endScopedExpression("classes", key, depth, savedDepth, completed);
      finishEffects?.(completed);
      this.#classExpressionStack.delete(key);
    }
  }

  #javaSelectedField(term, row) {
    // A selected list head still owes physical cardinality before rdf:nil
    // handling or lookup in the shared list cache.
    const predicate = row.predicate.value;
    if (isScopedListHead(predicate))
      requireSingleTriple(
        predicate,
        this.#constructorOutgoing(term, predicate).length,
      );
    return row;
  }

  #verifySelectedShape(term, selected, predicates) {
    const scope = this.#scopedExpressions;
    if (!scope?.canProve() || !scope.validated) return;
    for (const predicate of predicates) {
      // Detached validation must see competing or absent authored fields
      // before a consuming first-match construction changes the live store.
      const occurrence =
        selected?.predicate.value === predicate ? selected : undefined;
      scope.validated = scope.provesField(term, predicate, occurrence);
      if (!scope.validated) return;
    }
  }

  #verifySelectedClassInputs(term, selected) {
    this.#verifySelectedShape(
      term,
      selected.row ?? selected.property,
      JAVA_CLASS_SHAPES,
    );
    if (selected.operand) {
      this.#verifySelectedShape(
        term,
        selected.operand,
        JAVA_RESTRICTION_PROOF_FIELDS,
      );
      if (selected.kind && !selected.qualified && selected.qualifier) {
        // The consuming Java reader tolerates the qualifier. Detached
        // validation still has to check its unqualified grammar itself.
        this.#scopedExpressions.validated = false;
      } else if (selected.kind)
        this.#verifySelectedShape(
          term,
          selected.qualifier,
          JAVA_CARDINALITY_QUALIFIERS,
        );
    }
  }

  async #restriction(term, depth, selected) {
    const restrictionTypes = this.#constructorOutgoing(
      term,
      RDF_VOCABULARY.type,
    ).filter(isRestrictionTypeRow);
    if (restrictionTypes.length > 1) {
      throw new OWLSyntaxError(
        "A restriction has duplicate owl:Restriction types",
      );
    }
    if (restrictionTypes.length === 1) {
      this.#consume(restrictionTypes[0]);
    }

    if (selected) return this.#javaSelectedRestriction(selected, depth);
    const onProperties = this.#constructorOptional(
      term,
      OWL_VOCABULARY.onProperties,
    );
    if (onProperties) {
      this.#consume(onProperties);
      const properties = await this.#rdfList(onProperties, (item) =>
        this.#dataProperty(item),
      );
      this.#requireListArity(properties, 1, OWL_VOCABULARY.onProperties);
      const someValuesFrom = this.#constructorOptional(
        term,
        OWL_VOCABULARY.someValuesFrom,
      );
      const allValuesFrom = this.#constructorOptional(
        term,
        OWL_VOCABULARY.allValuesFrom,
      );
      if (
        Number(Boolean(someValuesFrom)) + Number(Boolean(allValuesFrom)) !==
        1
      ) {
        throw new OWLSyntaxError(
          "owl:onProperties requires exactly one data value restriction",
        );
      }
      const fillerQuad = someValuesFrom || allValuesFrom;
      this.#consume(fillerQuad);
      const filler = await this.#dataRange(fillerQuad.object, depth + 1);
      return someValuesFrom
        ? this.#dataFactory.getOWLDataSomeValuesFrom(properties, filler)
        : this.#dataFactory.getOWLDataAllValuesFrom(properties, filler);
    }

    const onProperty = this.#exactlyOne(
      term,
      OWL_VOCABULARY.onProperty,
      this.#constructorOutgoing(term, OWL_VOCABULARY.onProperty),
    );
    this.#consume(onProperty);
    const propertyTerm = onProperty.object;
    const someValuesFrom = this.#constructorOptional(
      term,
      OWL_VOCABULARY.someValuesFrom,
    );
    const allValuesFrom = this.#constructorOptional(
      term,
      OWL_VOCABULARY.allValuesFrom,
    );
    const hasValue = this.#constructorOptional(term, OWL_VOCABULARY.hasValue);
    const hasSelf = this.#constructorOptional(term, OWL_VOCABULARY.hasSelf);
    const cardinalities = [
      [OWL_VOCABULARY.minCardinality, "min", false],
      [OWL_VOCABULARY.maxCardinality, "max", false],
      [OWL_VOCABULARY.cardinality, "exact", false],
      [OWL_VOCABULARY.minQualifiedCardinality, "min", true],
      [OWL_VOCABULARY.maxQualifiedCardinality, "max", true],
      [OWL_VOCABULARY.qualifiedCardinality, "exact", true],
    ]
      .map(([predicate, cardinalityKind, qualified]) => ({
        cardinalityKind,
        quad: this.#constructorOptional(term, predicate),
        qualified,
      }))
      .filter(({ quad }) => quad);
    const restrictionCount =
      Number(Boolean(someValuesFrom)) +
      Number(Boolean(allValuesFrom)) +
      Number(Boolean(hasValue)) +
      Number(Boolean(hasSelf)) +
      cardinalities.length;
    if (restrictionCount !== 1) {
      throw new OWLSyntaxError(
        "An OWL restriction must contain exactly one restriction predicate",
        { nodeID: term.value },
      );
    }

    if (hasValue) {
      this.#consume(hasValue);
      return this.#hasValueExpression(propertyTerm, hasValue.object, depth);
    }
    if (hasSelf) {
      this.#consume(hasSelf);
      return this.#hasSelfExpression(propertyTerm, hasSelf.object, depth);
    }
    if (someValuesFrom || allValuesFrom) {
      const fillerQuad = someValuesFrom || allValuesFrom;
      this.#consume(fillerQuad);
      // The scoped matcher owns this entire decision, including rdf:type.
      // Legacy streaming shortcuts apply only to the original interpreter.
      if (this.#scopedExpressions)
        return this.#quantifiedExpression(
          propertyTerm,
          fillerQuad.object,
          this.#scopedExpressions.restrictionRole(
            term,
            propertyTerm,
            fillerQuad.object,
          ),
          someValuesFrom,
          depth,
        );
      const streamed =
        someValuesFrom &&
        propertyTerm.termType === "NamedNode" &&
        this.#javaRangeEvidence?.existentials?.has(propertyTerm.value) &&
        !this.#hasJavaLogicalPair(propertyTerm) &&
        !this.#hasLocalJavaRange(propertyTerm);
      // Java tries its object translator first for a dual filler. The
      // property's streaming data role remains available to other handlers.
      if (
        streamed &&
        fillerQuad.object.termType === "NamedNode" &&
        (this.#javaClassRange(fillerQuad.object) ||
          (!this.#javaDirectDataRange(fillerQuad.object) &&
            !this.#javaRangeEvidence.shared.has(fillerQuad.object.value)))
      ) {
        this.#checkExpressionDepth(depth + 1);
        return this.#dataFactory.getOWLObjectSomeValuesFrom(
          this.#dataFactory.getOWLObjectProperty(
            this.#iri.create(propertyTerm.value),
          ),
          this.#dataFactory.getOWLClass(
            this.#iri.create(fillerQuad.object.value),
          ),
        );
      }
      if (
        someValuesFrom &&
        ((this.#isJavaRdfTypeProperty(propertyTerm) &&
          this.#isJavaRdfTypeDatatype(fillerQuad.object)) ||
          (streamed &&
            (this.#javaDirectDataRange(fillerQuad.object) ||
              (fillerQuad.object.termType === "NamedNode" &&
                this.#javaRangeEvidence.shared.has(fillerQuad.object.value)))))
      ) {
        return this.#dataFactory.getOWLDataSomeValuesFrom(
          [
            this.#dataFactory.getOWLDataProperty(
              this.#iri.create(propertyTerm.value),
            ),
          ],
          await this.#dataRange(fillerQuad.object, depth + 1),
        );
      }
      const selectedCategory =
        (this.#hasJavaLogicalPair(propertyTerm) ||
          this.#hasLocalJavaRange(propertyTerm)) &&
        SUBJECT_TERM_TYPES.has(fillerQuad.object.termType)
          ? this.#categoryForRange(
              fillerQuad.object,
              this.#propertyEvidenceIndex(),
              propertyTerm.value,
            )
          : this.#preservedUniqueCategory(
              [propertyTerm],
              this.#preservedRangeCategories(fillerQuad.object, false),
            );
      return this.#quantifiedExpression(
        propertyTerm,
        fillerQuad.object,
        selectedCategory,
        someValuesFrom,
        depth,
      );
    }

    const [{ cardinalityKind, quad: cardinalityQuad, qualified }] =
      cardinalities;
    this.#consume(cardinalityQuad);
    const cardinality = this.#cardinality(cardinalityQuad.object);
    const onClass = this.#constructorOptional(term, OWL_VOCABULARY.onClass);
    const onDataRange = this.#constructorOptional(
      term,
      OWL_VOCABULARY.onDataRange,
    );
    if (
      qualified &&
      Number(Boolean(onClass)) + Number(Boolean(onDataRange)) !== 1
    ) {
      throw new OWLSyntaxError(
        "A qualified cardinality requires exactly one owl:onClass or owl:onDataRange",
      );
    }
    if (!qualified && (onClass || onDataRange)) {
      throw new OWLSyntaxError(
        "An unqualified cardinality cannot use owl:onClass or owl:onDataRange",
      );
    }
    const selectedCategory = this.#scopedExpressions
      ? onClass
        ? "object"
        : onDataRange
          ? "data"
          : this.#scopedExpressions.restrictionRole(term, propertyTerm)
      : this.#preservedUniqueCategory(
          [propertyTerm],
          onDataRange ? ["data"] : onClass ? ["object"] : ["data", "object"],
        );
    const data =
      onDataRange ||
      (!qualified &&
        propertyTerm.termType === "NamedNode" &&
        this.#javaRangeEvidence?.existentials?.has(propertyTerm.value)) ||
      this.#isDataPropertyTerm(propertyTerm, selectedCategory);

    return this.#cardinalityExpression(
      cardinality,
      cardinalityKind,
      propertyTerm,
      data,
      data ? onDataRange : onClass,
      depth,
    );
  }

  async #cardinalityExpression(
    cardinality,
    cardinalityKind,
    propertyTerm,
    data,
    qualifier,
    depth,
  ) {
    if (data) {
      const property = this.#javaRangeEvidence?.existentials?.has(
        propertyTerm.value,
      )
        ? this.#dataFactory.getOWLDataProperty(
            this.#iri.create(propertyTerm.value),
          )
        : this.#dataProperty(propertyTerm, false, depth + 1);
      if (this.#scopedExpressions)
        await this.#execution.afterFactoryCall(property);
      let filler;
      if (qualifier) {
        this.#consume(qualifier);
        filler = await this.#dataRange(qualifier.object, depth + 1);
      }
      const method = {
        exact: "getOWLDataExactCardinality",
        max: "getOWLDataMaxCardinality",
        min: "getOWLDataMinCardinality",
      }[cardinalityKind];
      return this.#dataFactory[method](cardinality, property, filler);
    }
    const property = await this.#objectPropertyExpression(
      propertyTerm,
      depth + 1,
    );
    let filler;
    if (qualifier) {
      this.#consume(qualifier);
      filler = await this.#classExpression(qualifier.object, depth + 1);
    }
    const method = {
      exact: "getOWLObjectExactCardinality",
      max: "getOWLObjectMaxCardinality",
      min: "getOWLObjectMinCardinality",
    }[cardinalityKind];
    return this.#dataFactory[method](cardinality, property, filler);
  }

  #typedIndividual(term) {
    return (
      this.#scopedExpressions?.individual?.(term) ?? this.#individual(term)
    );
  }

  async #hasValueExpression(propertyTerm, value, depth) {
    if (value.termType === "Literal") {
      const property = this.#dataProperty(propertyTerm, false, depth + 1);
      if (this.#scopedExpressions)
        await this.#execution.afterFactoryCall(property);
      const literal = this.#literal(value);
      if (this.#scopedExpressions)
        await this.#execution.afterFactoryCall(literal);
      return this.#dataFactory.getOWLDataHasValue(property, literal);
    }
    const property = await this.#objectPropertyExpression(
      propertyTerm,
      depth + 1,
    );
    const individual = this.#typedIndividual(value);
    if (this.#scopedExpressions)
      await this.#execution.afterFactoryCall(individual);
    return this.#dataFactory.getOWLObjectHasValue(property, individual);
  }

  async #hasSelfExpression(propertyTerm, value, depth) {
    const nativeLiteral =
      this.#configuration.parsingMode === "compatible" &&
      this.#rdfReconstructionPolicy.recoversUnusedSelfRestrictions &&
      value.termType === "Literal";
    if (!nativeLiteral && !this.#booleanLiteral(value)) {
      throw new OWLSyntaxError("owl:hasSelf requires the literal true");
    }
    const expression = this.#dataFactory.getOWLObjectHasSelf(
      this.#javaAssertionObjectPropertyIris
        ? await this.#objectPropertyExpressionForAxiom(propertyTerm, depth + 1)
        : await this.#objectPropertyExpression(propertyTerm, depth + 1),
    );
    if (propertyTerm.termType === "NamedNode")
      this.#scopedExpressions?.structuralUse?.(
        propertyTerm,
        "has-self-property",
      );
    return expression;
  }

  async #javaSelectedRestriction(
    { property, operand, role, kind, qualifier, ownDataInference },
    depth,
  ) {
    this.#consume(property);
    this.#consume(operand);
    const propertyTerm = property.object;
    const predicate = operand.predicate.value;
    if (predicate === OWL_VOCABULARY.hasValue)
      return this.#hasValueExpression(propertyTerm, operand.object, depth);
    if (predicate === OWL_VOCABULARY.hasSelf)
      return this.#hasSelfExpression(propertyTerm, operand.object, depth);
    if (!kind)
      return this.#quantifiedExpression(
        propertyTerm,
        operand.object,
        role,
        predicate === OWL_VOCABULARY.someValuesFrom,
        depth,
        ownDataInference,
      );
    const eligible = this.#cardinality(this.#authoredRow(operand).object, true);
    const overflow = typeof eligible === "string" || eligible > 2_147_483_647;
    // The consuming conversion preserves Java's value without certifying
    // the authored value for a detached reader.
    if (overflow) this.#scopedExpressions.validated = false;
    const cardinality = overflow ? 0 : eligible;
    return this.#cardinalityExpression(
      cardinality,
      kind,
      propertyTerm,
      role === "data",
      qualifier,
      depth,
    );
  }

  async #quantifiedExpression(
    propertyTerm,
    operand,
    selectedCategory,
    someValuesFrom,
    depth,
    ownDataInference = false,
  ) {
    if (this.#isDataPropertyTerm(propertyTerm, selectedCategory)) {
      const property = this.#dataProperty(
        propertyTerm,
        ownDataInference,
        depth + 1,
      );
      if (this.#scopedExpressions)
        await this.#execution.afterFactoryCall(property);
      const filler = await this.#dataRange(operand, depth + 1);
      return someValuesFrom
        ? this.#dataFactory.getOWLDataSomeValuesFrom([property], filler)
        : this.#dataFactory.getOWLDataAllValuesFrom([property], filler);
    }
    const property = await this.#objectPropertyExpression(
      propertyTerm,
      depth + 1,
    );
    const filler =
      !this.#scopedExpressions &&
      selectedCategory === "object" &&
      (this.#hasJavaLogicalPair(propertyTerm) ||
        this.#hasLocalJavaRange(propertyTerm)) &&
      operand.termType === "NamedNode"
        ? this.#dataFactory.getOWLClass(this.#iri.create(operand.value))
        : await this.#classExpression(operand, depth + 1);
    return someValuesFrom
      ? this.#dataFactory.getOWLObjectSomeValuesFrom(property, filler)
      : this.#dataFactory.getOWLObjectAllValuesFrom(property, filler);
  }

  async #dataRange(term, depth) {
    this.#checkExpressionDepth(depth);
    const scope = this.#scopedExpressions;
    const select = scope?.selectDataRange;
    const named = term.termType === "NamedNode";
    if (named && (!scope || scope.hasRole("datatype", term))) {
      this.#datatypeIris.add(term.value);
      this.#scopedExpressions?.structuralUse?.(term, "datatype");
      const value = this.#dataFactory.getOWLDatatype(
        this.#iri.create(term.value),
      );
      return scope ? this.#execution.afterFactoryCall(value) : value;
    }
    if (!named && term.termType !== "BlankNode") {
      throw new OWLSyntaxError("Invalid RDF term for an OWL data range", {
        termType: term.termType,
      });
    }
    const key = termKey(term);
    if (this.#anonymousClassNodes.has(key)) {
      throw new OWLSyntaxError(
        "An anonymous class expression cannot be used as a data range",
      );
    }
    if (!select && this.#dataRangeCache.has(key)) {
      this.#checkScopedConstructorHit("ranges", key, depth);
      return this.#dataRangeCache.get(key);
    }
    const shared = this.#validatedConstructor("ranges", key, depth);
    if (shared) return shared;
    if (this.#dataRangeStack.has(key)) {
      throw new OWLSyntaxError("Cyclic RDF data-range structure");
    }
    const preparation =
      (!select || scope.canProve()) && this.#read.ensurePrepared?.(term);
    if (preparation) await preparation;
    this.#dataRangeStack.add(key);
    const savedDepth = this.#beginScopedExpression(depth);
    const finishEffects = this.#scopedExpressions?.beginEffects?.(
      "ranges",
      term,
    );
    let completed;
    try {
      if (select) await this.#execution.cooperate();
      const selected = select?.(term);
      if (selected) this.#verifySelectedShape(term, selected, JAVA_DATA_SHAPES);
      const pattern = (predicate) =>
        select
          ? selected?.predicate.value === predicate
            ? this.#javaSelectedField(term, selected)
            : undefined
          : this.#constructorOptional(term, predicate);
      const intersection = pattern(OWL_VOCABULARY.intersectionOf);
      const union = pattern(OWL_VOCABULARY.unionOf);
      const modernComplement = pattern(OWL_VOCABULARY.datatypeComplementOf);
      // Detached validation must check both authored resource fields even
      // when the modern member takes precedence in the complement family.
      const legacyComplement = this.#scopedExpressions
        ? pattern(OWL_VOCABULARY.complementOf)
        : undefined;
      const complement = modernComplement ?? legacyComplement;
      const oneOf = pattern(OWL_VOCABULARY.oneOf);
      const onDatatype = pattern(OWL_VOCABULARY.onDatatype);
      const patterns = [
        intersection,
        union,
        complement,
        oneOf,
        onDatatype,
      ].filter(Boolean);
      if (scope && (select || named) && patterns.length === 0) {
        const iri = this.#iri.create(
          // A detached named no-match needs a typed placeholder for its
          // parent validator, without acquiring a published Java error ID.
          select
            ? "http://org.semanticweb.owlapi/error#Error" +
                ++javaParseErrorNumber
            : term.value,
        );
        completed = await this.#execution.afterFactoryCall(
          this.#dataFactory.getOWLDatatype(iri),
        );
        this.#scopedExpressions.validated = false;
        return completed;
      }
      if (patterns.length !== 1) {
        throw new OWLSyntaxError(
          "An anonymous data range must have exactly one recognized OWL shape",
          { nodeID: term.value },
        );
      }
      let dataRange;
      if (intersection || union) {
        const pattern = intersection || union;
        this.#consume(pattern);
        const list = await this.#typedList(
          pattern,
          (item) =>
            select && item.termType === "Literal"
              ? OMIT_TYPED_MEMBER
              : this.#dataRange(item, depth + 1),
          "data range",
          depth + 1,
        );
        const { members: operands, physicalCount } = list;
        this.#requireListArity(
          { length: physicalCount },
          2,
          pattern.predicate.value,
        );
        const filtered = operands.length !== physicalCount;
        if (filtered)
          this.#requireListArity(operands, 1, pattern.predicate.value);
        const operation = intersection
          ? "getOWLDataIntersectionOf"
          : "getOWLDataUnionOf";
        const factory =
          scope && hasNativeFactoryOperation(this.#originalFactory, operation)
            ? (this.#javaDataBooleanFactory ??=
                createSourcePreservingDataFactory(this.#originalFactory))
            : this.#dataFactory;
        try {
          dataRange = await this.#projectExpressionList(
            list,
            operation,
            (members) =>
              filtered && factory !== this.#dataFactory
                ? createJavaFilteredDataBoolean(
                    factory,
                    intersection
                      ? OWLObjectKind.DATA_INTERSECTION_OF
                      : OWLObjectKind.DATA_UNION_OF,
                    members,
                    physicalCount,
                  )
                : factory[operation](members),
          );
        } catch (error) {
          if (!scope || factory !== this.#dataFactory) throw error;
          // A successful factory return can surface the caller's abort
          // reason here, even when it is itself a factory arity error.
          this.#execution.check();
          if (
            !(error instanceof RangeError) ||
            error.message !== "operands requires at least 2 value(s)"
          )
            throw error;
          // A supplied operation can also reject an unrelated argument.
          // Only a genuinely singleton operand set has this limitation.
          if ((await countDistinctUpTo(operands, 2, this.#execution)) !== 1)
            throw error;
          throw new UnsupportedConstructError(
            "The supplied data factory cannot represent a Java singleton data range",
            { construct: pattern.predicate.value },
          );
        }
      } else if (complement) {
        this.#consume(complement);
        dataRange = this.#dataFactory.getOWLDataComplementOf(
          await this.#dataRange(complement.object, depth + 1),
        );
      } else if (oneOf) {
        this.#consume(oneOf);
        const list = await this.#typedList(
          oneOf,
          (item) =>
            select && item.termType !== "Literal"
              ? OMIT_TYPED_MEMBER
              : this.#literal(item),
          "literal",
          depth,
        );
        if (
          list.physicalCount === 0 &&
          (this.#owl1DataRangeNodes.has(key) ||
            this.#scopedExpressions?.hasRole("legacyDataRange", term)) &&
          this.#configuration.parsingMode !== "preserve"
        ) {
          dataRange = this.#dataFactory.getOWLDataComplementOf(
            this.#dataFactory.getOWLDatatype(
              this.#iri.create(RDFS_VOCABULARY.Literal),
            ),
          );
        } else {
          this.#requireListArity(list.members, 1, OWL_VOCABULARY.oneOf);
          dataRange = await this.#projectExpressionList(
            list,
            "getOWLDataOneOf",
            (members) => this.#dataFactory.getOWLDataOneOf(members),
          );
        }
      } else {
        dataRange = await this.#datatypeRestriction(
          term,
          depth,
          select ? onDatatype : undefined,
        );
      }
      if (scope) await this.#execution.afterFactoryCall(dataRange);
      this.#consumeConstructorTypes(term, [
        OWL_VOCABULARY.DataRange,
        RDFS_VOCABULARY.Datatype,
      ]);
      if (!select) this.#dataRangeCache.set(key, dataRange);
      completed = dataRange;
      return dataRange;
    } finally {
      if (this.#scopedExpressions)
        this.#endScopedExpression(
          "ranges",
          key,
          depth,
          savedDepth,
          completed,
          !select,
        );
      finishEffects?.(completed);
      this.#dataRangeStack.delete(key);
    }
  }

  async #datatypeRestriction(term, depth = 0, selected) {
    const scope = this.#scopedExpressions;
    const onDatatype =
      selected ??
      this.#exactlyOne(
        term,
        OWL_VOCABULARY.onDatatype,
        this.#constructorOutgoing(term, OWL_VOCABULARY.onDatatype),
      );
    if (selected) {
      if (!scope?.selectDataRange || !this.#consume(selected))
        throw new OWLSyntaxError("The selected owl:onDatatype is unavailable");
    } else this.#consume(onDatatype);
    if (scope && onDatatype.object.termType === "BlankNode") {
      this.#checkExpressionDepth(depth + 1);
      return this.#dataFactory.getOWLDatatype(scope.datatypeCallbackIri(term));
    }
    const base = requireNamedNode(
      onDatatype.object,
      "owl:onDatatype requires an IRI datatype",
    );
    const datatype = scope
      ? await this.#dataRange(base, depth + 1)
      : this.#dataFactory.getOWLDatatype(this.#iri.create(base.value));
    if (datatype.kind !== OWLObjectKind.DATATYPE)
      throw new OWLSyntaxError("owl:onDatatype must resolve to a datatype");
    const lists =
      this.#retainsJavaLiteralRdfType() &&
      (scope || term.termType === "BlankNode")
        ? javaRestrictionLists(
            this.#scopedExpressions?.constructorRead ?? this.#read,
            this.#execution,
            term,
          )
        : undefined;
    if (lists?.length === 0) {
      const direct = [];
      for (const quad of javaDirectFacets(
        scope?.constructorRead ?? this.#read,
        this.#execution,
        term,
      )) {
        const facet = this.#readFacet(quad);
        direct.push(facet instanceof Promise ? await facet : facet);
      }
      if (direct.length)
        return this.#dataFactory.getOWLDatatypeRestriction(datatype, direct);
    }
    const withRestrictions = this.#exactlyOne(
      term,
      OWL_VOCABULARY.withRestrictions,
      lists ?? this.#constructorOutgoing(term, OWL_VOCABULARY.withRestrictions),
    );
    this.#consume(withRestrictions);
    // Detached validation can reuse an authored facet. A consuming cell
    // instead selects from the literals still live at that visit.
    const validated = scope && !selected ? new Map() : undefined;
    const track =
      selected &&
      hasNativeFactoryOperation(
        this.#originalFactory,
        "getOWLDatatypeRestriction",
      );
    const head =
      track && this.#termIndexKey(this.#authoredRow(withRestrictions).object);
    let exhausted = 0;
    const list = await this.#typedList(
      withRestrictions,
      async (item) => {
        if (item.termType !== "Literal" && (!selected || scope.canProve())) {
          const preparation = this.#read.ensurePrepared?.(item);
          if (preparation) await preparation;
        }
        if (selected) {
          if (item.termType === "Literal") return OMIT_TYPED_MEMBER;
          const value = await this.#javaListedFacet(item);
          if (track) {
            const key = this.#termIndexKey(item);
            if (value !== OMIT_TYPED_MEMBER)
              (scope.facetHeads ??= new Map()).set(key, head);
            else {
              const prior = scope.facetHeads?.get(key);
              if (prior !== undefined && prior !== head) exhausted++;
            }
          }
          return value;
        }
        if (!validated) return this.#facetRestriction(item);
        const key = this.#termIndexKey(item);
        if (!validated.has(key))
          validated.set(key, await this.#facetRestriction(item));
        return validated.get(key);
      },
      "facet restriction",
      depth,
    );
    const { members: restrictions, physicalCount } = list;
    // A cached complete list has already justified its empty translation.
    // A fresh one must account for every physical cell, including omissions.
    if (
      track &&
      restrictions.length === 0 &&
      physicalCount > 0 &&
      (exhausted === physicalCount || scope.exhaustedFacets?.has(restrictions))
    ) {
      scope.validated = false;
      (scope.exhaustedFacets ??= new WeakSet()).add(restrictions);
      return createJavaExhaustedFacetRestriction(
        this.#originalFactory,
        datatype,
      );
    }
    this.#requireListArity(restrictions, 1, OWL_VOCABULARY.withRestrictions);
    return this.#projectExpressionList(
      list,
      "getOWLDatatypeRestriction",
      (members) =>
        this.#dataFactory.getOWLDatatypeRestriction(datatype, members),
      datatype,
    );
  }

  #javaListedFacet(term) {
    const scope = this.#scopedExpressions;
    for (const predicate of JAVA_RDF_FACETS) {
      const row = scope.firstFacetLiteral(term, predicate);
      if (!row) continue;
      // The priority choice alone cannot certify the detached grammar.
      // Compare only with the indexed, immutable authored literal view.
      if (scope.canProve() && scope.validated) {
        const literals = this.#read.constructorOutgoing(
          term,
          undefined,
          "literal",
        );
        scope.validated =
          term.termType === "BlankNode" &&
          literals.length === 1 &&
          constructorOccurrenceMatches(row, literals[0]);
      }
      return this.#readFacet(row);
    }
    return OMIT_TYPED_MEMBER;
  }

  #facetRestriction(term) {
    if (term.termType !== "BlankNode") {
      throw new OWLSyntaxError(
        "A datatype facet restriction must be a blank node",
      );
    }
    const candidates = this.#constructorOutgoing(term, undefined, true).filter(
      ({ object, predicate }) =>
        object.termType === "Literal" &&
        predicate.value !== RDF_VOCABULARY.type,
    );
    if (candidates.length !== 1) {
      throw new OWLSyntaxError(
        "A datatype facet restriction must contain exactly one facet value",
        { observed: candidates.length },
      );
    }
    return this.#readFacet(candidates[0]);
  }

  #readFacet(currentQuad) {
    this.#consume(currentQuad);
    const predicate = this.#iri.create(currentQuad.predicate.value);
    const literal = this.#literal(currentQuad.object);
    if (!this.#scopedExpressions)
      return this.#dataFactory.getOWLFacetRestriction(predicate, literal);
    const ready = this.#execution.afterFactoryCall(literal);
    const construct = (value) =>
      this.#execution.afterFactoryCall(
        this.#dataFactory.getOWLFacetRestriction(predicate, value),
      );
    return ready instanceof Promise ? ready.then(construct) : construct(ready);
  }

  async #objectPropertyExpression(term, depth, definitionOnly = false) {
    if (this.#scopedExpressions) {
      // The traversal owns both the destructive inverse read and its cache.
      const { value, height, agreesWithAuthored } =
        await this.#scopedExpressions.objectProperty(term, depth);
      if (!agreesWithAuthored) this.#scopedExpressions.validated = false;
      this.#scopedExpressions.structuralUse?.(term, "object");
      this.#scopedExpressions.deepest = Math.max(
        this.#scopedExpressions.deepest,
        depth + height,
      );
      return value;
    }
    this.#checkExpressionDepth(depth);
    if (term.termType === "NamedNode") {
      if (this.#hasJavaLogicalPair(term) || this.#hasLocalJavaRange(term))
        return this.#dataFactory.getOWLObjectProperty(
          this.#iri.create(term.value),
        );
      const conflictingCategories = this.#propertyCategories(term.value).filter(
        (category) => category !== "object",
      );
      if (
        conflictingCategories.length > 0 &&
        !(
          this.#configuration.parsingMode === "preserve" &&
          this.#objectPropertyIris.has(term.value)
        )
      ) {
        throw new OWLSyntaxError(
          "A property in another OWL category cannot be used as an object property expression",
          { iri: term.value, propertyCategories: conflictingCategories },
        );
      }
      this.#objectPropertyIris.add(term.value);
      return this.#dataFactory.getOWLObjectProperty(
        this.#iri.create(term.value),
      );
    }
    if (term.termType !== "BlankNode") {
      throw new OWLSyntaxError(
        "Invalid RDF term for an object property expression",
      );
    }
    const key = termKey(term);
    if (this.#javaRangeEvidence && !definitionOnly) {
      if (this.#javaPreload) this.#javaPreload.push(key);
      else (this.#javaInverseUses ??= new Set()).add(key);
    }
    if (this.#objectPropertyExpressionCache.has(key)) {
      return this.#objectPropertyExpressionCache.get(key);
    }
    if (this.#objectPropertyExpressionStack.has(key)) {
      throw new OWLSyntaxError("Cyclic inverse object-property expression");
    }
    this.#objectPropertyExpressionStack.add(key);
    try {
      const inverse = this.#exactlyOne(term, OWL_VOCABULARY.inverseOf);
      this.#consume(inverse);
      const expression = this.#dataFactory.getOWLObjectInverseOf(
        await this.#objectPropertyExpression(inverse.object, depth + 1),
      );
      this.#objectPropertyExpressionCache.set(key, expression);
      return expression;
    } finally {
      this.#objectPropertyExpressionStack.delete(key);
    }
  }

  async #objectPropertyExpressionForAxiom(term, depth) {
    if (term.termType === "NamedNode") {
      const conflictingCategories = this.#propertyCategories(term.value).filter(
        (category) => category !== "object",
      );
      if (conflictingCategories.length > 0) {
        this.#requireCompatiblePropertyCategoryReuse(
          term.value,
          "object",
          conflictingCategories,
        );
        return this.#dataFactory.getOWLObjectProperty(
          this.#iri.create(term.value),
        );
      }
    }
    return this.#objectPropertyExpression(term, depth);
  }

  #dataProperty(term, ownDataInference = false, depth = 0) {
    if (this.#scopedExpressions && SUBJECT_TERM_TYPES.has(term.termType)) {
      this.#checkExpressionDepth(depth);
      // The consuming operand identifies a data predicate. A streaming
      // existential cannot supply independent evidence for its own role.
      return this.#scopedExpressions.dataProperty(term, !ownDataInference);
    }
    const named = requireNamedNode(
      term,
      "OWL data property expressions require an IRI",
    );
    if (this.#hasJavaLogicalPair(named) || this.#hasLocalJavaRange(named))
      return this.#dataFactory.getOWLDataProperty(
        this.#iri.create(named.value),
      );
    const conflictingCategories = this.#propertyCategories(named.value).filter(
      (category) => category !== "data",
    );
    if (
      conflictingCategories.length > 0 &&
      !(
        this.#configuration.parsingMode === "preserve" &&
        this.#dataPropertyIris.has(named.value)
      )
    ) {
      throw new OWLSyntaxError(
        "A property in another OWL category cannot be used as a data property expression",
        { iri: named.value, propertyCategories: conflictingCategories },
      );
    }
    this.#dataPropertyIris.add(named.value);
    return this.#dataFactory.getOWLDataProperty(this.#iri.create(named.value));
  }

  #dataPropertyForAxiom(term, local = false) {
    const named = requireNamedNode(
      term,
      "OWL data property expressions require an IRI",
    );
    const conflictingCategories = this.#propertyCategories(named.value).filter(
      (category) => category !== "data",
    );
    if (conflictingCategories.length > 0) {
      this.#requireCompatiblePropertyCategoryReuse(
        named.value,
        "data",
        conflictingCategories,
      );
    }
    if (local || conflictingCategories.length > 0) {
      return this.#dataFactory.getOWLDataProperty(
        this.#iri.create(named.value),
      );
    }
    return this.#dataProperty(named);
  }

  #propertyCategories(iri) {
    return [
      ["annotation", this.#annotationPropertyIris],
      ["data", this.#dataPropertyIris],
      ["object", this.#objectPropertyIris],
    ]
      .filter(([, values]) => values.has(iri))
      .map(([category]) => category);
  }

  #preservedUniqueCategory(
    terms,
    allowed = ["annotation", "data", "object"],
    knownPredicatesOnly = false,
  ) {
    if (this.#configuration.parsingMode !== "preserve") return undefined;
    const categories = terms.map((term) =>
      term.termType === "NamedNode"
        ? this.#propertyCategories(term.value)
        : ["object"],
    );
    // The assertion loop also visits rdf:type and other structural predicates.
    // Unknown ordinary predicates remain unconsumed and fail final accounting;
    // their literal/resource object alone cannot distinguish an annotation.
    if (knownPredicatesOnly && categories.every((values) => !values.length))
      return undefined;
    const candidates = allowed.filter((category) =>
      categories.every((values) => !values.length || values.includes(category)),
    );
    if (candidates.length !== 1)
      throw new OWLSyntaxError(
        "The RDF statement does not identify one OWL property role",
        {
          reason: candidates.length
            ? "RDF_AMBIGUOUS_PROPERTY_ROLE"
            : "RDF_INCOMPATIBLE_PROPERTY_ROLES",
          properties: terms.map((term) => term.value),
          propertyCategories: candidates,
        },
      );
    return candidates[0];
  }

  #preservedRangeCategories(term, annotationAllowed = true) {
    const data = this.#isDataRangeTerm(term),
      object = this.#isKnownClassExpressionTerm(term);
    return [
      ...(annotationAllowed && term.termType === "NamedNode"
        ? ["annotation"]
        : []),
      ...(!object || data ? ["data"] : []),
      ...(!data || object ? ["object"] : []),
    ];
  }

  #preservedAxiomCategory(quad) {
    if (this.#configuration.parsingMode !== "preserve") return undefined;
    if (
      [
        RDFS_VOCABULARY.subPropertyOf,
        OWL_VOCABULARY.equivalentProperty,
        OWL_VOCABULARY.propertyDisjointWith,
      ].includes(quad.predicate.value)
    ) {
      return this.#preservedUniqueCategory(
        [quad.subject, quad.object],
        quad.predicate.value === RDFS_VOCABULARY.subPropertyOf
          ? undefined
          : ["data", "object"],
      );
    }
    if (quad.predicate.value === RDFS_VOCABULARY.domain)
      return this.#preservedUniqueCategory(
        [quad.subject],
        quad.object.termType === "NamedNode" ? undefined : ["data", "object"],
      );
    if (quad.predicate.value === RDFS_VOCABULARY.range)
      return this.#preservedUniqueCategory(
        [quad.subject],
        this.#preservedRangeCategories(quad.object),
      );
    return undefined;
  }

  #requireCompatiblePropertyCategoryReuse(
    iri,
    requestedCategory,
    existingCategories,
  ) {
    if (
      this.#configuration.parsingMode === "preserve" &&
      this.#propertyCategories(iri).includes(requestedCategory)
    )
      return;
    if (this.#configuration.parsingMode !== "compatible") {
      throw new OWLSyntaxError(
        "An IRI cannot be reused in another OWL property category",
        { existingCategories, iri, requestedCategory },
      );
    }
    if (this.#configuration.collectWarnings)
      warnCategoryReuse(
        this.#diagnostics,
        iri,
        existingCategories,
        requestedCategory,
      );
  }

  #annotationProperty(term, selectedCategory) {
    const named = requireNamedNode(
      term,
      "OWL annotation properties require an IRI",
    );
    if (
      selectedCategory !== "annotation" &&
      (this.#dataPropertyIris.has(named.value) ||
        this.#objectPropertyIris.has(named.value)) &&
      !(
        this.#configuration.parsingMode === "preserve" &&
        this.#annotationPropertyIris.has(named.value)
      )
    ) {
      throw new OWLSyntaxError(
        "An object or data property cannot be used as an annotation property",
        { iri: named.value },
      );
    }
    this.#annotationPropertyIris.add(named.value);
    return this.#dataFactory.getOWLAnnotationProperty(
      this.#iri.create(named.value),
    );
  }

  #individual(term) {
    if (term.termType === "NamedNode") {
      this.#individualIris.add(term.value);
      this.#scopedExpressions?.structuralUse?.(term, "individual");
      return this.#dataFactory.getOWLNamedIndividual(
        this.#iri.create(term.value),
      );
    }
    if (term.termType === "BlankNode") {
      return this.#dataFactory.getOWLAnonymousIndividual(
        term.value,
        this.#documentScope,
      );
    }
    throw new OWLSyntaxError("An OWL individual cannot be an RDF literal");
  }

  #annotationSubject(term) {
    if (term.termType === "NamedNode") {
      return this.#iri.create(term.value);
    }
    if (term.termType === "BlankNode") {
      return this.#dataFactory.getOWLAnonymousIndividual(
        term.value,
        this.#documentScope,
      );
    }
    throw new OWLSyntaxError(
      "An annotation assertion subject must be an IRI or blank node",
    );
  }

  #literal(term) {
    return literalValue(this.#dataFactory, this.#iri, term);
  }

  #unsupportedRuleMember(construct, subject) {
    throw new UnsupportedConstructError(
      "Unsupported SWRL rule member: " + construct,
      { construct, subject: subject.value },
    );
  }

  // The Java traversal supplies its post-stream roles and owns all publication
  // and consumption. Only the rule subgraphs enter the structural readers here.
  #prepareScopedExpressions(scope, remapped) {
    const { objectProperty, hasRole } = scope;
    const source = remapped
      ? this.#read.constructorOutgoing
      : scope.constructorOutgoing;
    const completedConstructors =
      remapped || !scope.hasAuthoredInputs()
        ? undefined
        : { classes: new Map(), ranges: new Map() };
    const canProve = () =>
      completedConstructors !== undefined && scope.authoredInputsFinal();
    // The Java memberships are positive observations. Copying them into
    // exclusive category sets makes a second role veto a valid typed use.
    this.#scopedExpressions = {
      objectProperty: (term, depth) => objectProperty(term, depth, !remapped),
      dataProperty: (term, independent) =>
        scope.dataProperty(term, !remapped, independent),
      datatypeCallbackIri: scope.datatypeCallbackIri,
      restrictionRole: scope.restrictionRole,
      provesField: (term, predicate, selected) => {
        const kind = isRestrictionOperand(predicate)
          ? "restriction"
          : "resource";
        const live = scope.constructorOccurrence(
          term,
          predicate,
          kind,
          selected,
        );
        if (live !== selected) return false;
        const authored = this.#read.constructorOccurrence(
          term,
          predicate,
          kind,
        );
        if (!selected || !authored) return selected === authored;
        return isScopedListHead(predicate)
          ? constructorOccurrenceMatches(
              this.#listOwnerEdge(selected),
              this.#listOwnerEdge(authored),
            )
          : constructorOccurrenceMatches(selected, authored);
      },
      constructorRead: {
        outgoing: (subject, predicate, literal, prove = true) => {
          const kind = literal
            ? "literal"
            : isRestrictionOperand(predicate)
              ? "restriction"
              : "resource";
          const rows = source(subject, predicate, kind);
          if (canProve() && prove && this.#scopedExpressions.validated) {
            const authored = this.#read.constructorOutgoing(
              subject,
              predicate,
              kind,
            );
            // Streaming can claim the optional Restriction marker
            // before construction. Its validator only rejects duplicates.
            this.#scopedExpressions.validated =
              predicate === RDF_VOCABULARY.type
                ? authored.filter(isRestrictionTypeRow).length <= 1
                : constructorInputsAgree(
                    rows,
                    authored,
                    this.#execution,
                    isScopedListHead(predicate)
                      ? (row) => this.#listOwnerEdge(row)
                      : undefined,
                  );
          }
          return rows;
        },
      },
      completedConstructors,
      canProve,
      selectClass: remapped ? undefined : scope.selectClass,
      selectDataRange: remapped ? undefined : scope.selectDataRange,
      firstFacetLiteral: remapped ? undefined : scope.firstFacetLiteral,
      individual: remapped ? undefined : scope.individual,
      beginEffects: remapped ? undefined : scope.beginEffects,
      reuseEffects: remapped ? undefined : scope.reuseEffects,
      beginListEffects: remapped ? undefined : scope.beginListEffects,
      reuseListEffects: remapped ? undefined : scope.reuseListEffects,
      claimListCell: scope.claimListCell,
      beginList: scope.beginList,
      admittedLists: remapped ? undefined : scope.admittedLists,
      liveLists: remapped ? undefined : scope.liveLists,
      memberProjection: scope.memberProjection,
      consumeConstructorTypes: remapped
        ? undefined
        : scope.consumeConstructorTypes,
      listDiagnostics: remapped ? undefined : scope.listDiagnostics,
      authoredRow: scope.authoredRow,
      borrowConstructor: remapped
        ? (kind, key) => scope.completedConstructor?.(kind, key)
        : undefined,
      structuralUse: remapped ? undefined : scope.structuralUse,
      equivalentClasses: remapped ? undefined : scope.equivalentClasses,
      classListMember: remapped ? undefined : scope.classListMember,
      literalRepresentative: scope.literalRepresentative,
      hasRole,
      checkCell: scope.checkCell,
      classes: new Map(),
      ranges: new Map(),
      deepest: 0,
      validated: true,
    };
    if (completedConstructors) {
      // Only a completed consuming constructor can supply later detached
      // validation. The physical expression subject and kind identify it
      // within this document, independently of the referring rule owner.
      scope.completedConstructor = (kind, key) =>
        completedConstructors[kind].get(key);
    }
  }

  prepareJavaTypedReads(scope) {
    this.#prepareScopedExpressions(scope, false);
    const targets = this.#reificationTargets(javaSynonym, true);
    const outgoing = this.#read.orderedOutgoing;
    const chainCells = new Map(),
      suffixIds = new Map(),
      assertedChains = new Map();
    const empty = { length: 0 };
    // Cells in one validated run share a moving frontier. A cap applies to
    // the distance from this start, never to the frontier or a later start.
    // Joined runs translate their offsets into the downstream coordinates.
    const chainShape = async (head) => {
      let remaining = this.#configuration.maxRdfListLength;
      let node = head;
      let start, segment;
      while (node.termType === "BlankNode") {
        if (!remaining) return;
        const pause = this.#execution.cooperate();
        if (pause) await pause;
        const key = this.#termIndexKey(node);
        const known = chainCells.get(key);
        if (known) {
          let { run, offset } = known;
          while (run.parent) {
            const turn = this.#execution.cooperate();
            if (turn) await turn;
            // Halve a path of joined runs without revisiting their cells.
            if (run.parent.parent) {
              run.shift += run.parent.shift;
              run.parent = run.parent.parent;
            }
            offset += run.shift;
            run = run.parent;
          }
          if (segment === run) {
            // Every cell of this component reaches the same frontier.
            run.invalid = true;
            return;
          }
          if (segment) {
            segment.last.next = known;
            segment.parent = run;
            segment.shift = offset - segment.length;
          }
          if (run.invalid || run.length - offset > remaining) return;
          remaining -= run.length - offset;
          start ??= known;
          segment = run;
          node = run.frontier;
          continue;
        }
        const firstRows = outgoing(node, RDF_VOCABULARY.first);
        const first =
          firstRows instanceof Promise ? await firstRows : firstRows;
        const restRows = outgoing(node, RDF_VOCABULARY.rest);
        const rest = restRows instanceof Promise ? await restRows : restRows;
        segment ??= { length: 0 };
        if (
          first.length !== 1 ||
          rest.length !== 1 ||
          first[0].object.termType !== "NamedNode"
        ) {
          segment.invalid = true;
          chainCells.set(key, { run: segment, offset: segment.length });
          return;
        }
        const cell = {
          run: segment,
          offset: segment.length++,
          member: first[0].object.value,
        };
        chainCells.set(key, cell);
        start ??= cell;
        if (segment.last) segment.last.next = cell;
        segment.last = cell;
        node = rest[0].object;
        segment.frontier = node;
        remaining--;
      }
      if (node.termType !== "NamedNode" || node.value !== RDF_VOCABULARY.nil)
        return;
      // Only a proved terminator earns an exact signature. Intern each
      // physical suffix once, including a shorter use of a truncated run.
      const path = [];
      let cursor = start;
      while (cursor && !cursor.suffix) {
        const turn = this.#execution.cooperate();
        if (turn) await turn;
        path.push(cursor);
        cursor = cursor.next;
      }
      let suffix = cursor?.suffix ?? empty;
      while (path.length) {
        const pause = this.#execution.cooperate();
        if (pause) await pause;
        const cell = path.pop();
        let byTail = suffixIds.get(cell.member);
        if (!byTail) suffixIds.set(cell.member, (byTail = new Map()));
        if (!byTail.has(suffix))
          byTail.set(suffix, { length: suffix.length + 1 });
        suffix = byTail.get(suffix);
        cell.suffix = suffix;
      }
      if (suffix.length >= 2) return suffix;
    };
    return {
      matchReifiedTarget: async (source, predicate, target) => {
        if (target.termType !== "BlankNode") return "represented";
        const chain = predicate.value === OWL_VOCABULARY.propertyChainAxiom;
        if (!chain && !classExpressionAxiomPredicates.has(predicate.value))
          return "represented";
        if (await targets.isAsserted(source, predicate, target))
          return "asserted";
        if (chain) {
          if (source.termType !== "NamedNode") return;
          const key = this.#termIndexKey(source);
          let signatures = assertedChains.get(key);
          if (!signatures) {
            signatures = new Map();
            const selected = outgoing(source, predicate.value);
            const rows =
              selected instanceof Promise ? await selected : selected;
            for (const { object } of rows) {
              const pause = this.#execution.cooperate();
              if (pause) await pause;
              const shape = await chainShape(object);
              if (shape !== undefined)
                signatures.set(shape, !signatures.has(shape));
            }
            assertedChains.set(key, signatures);
          }
          if (
            signatures.size > 0 &&
            signatures.get(await chainShape(target)) === true
          )
            return "copied-chain";
          return;
        }
        if (predicate.value === RDFS_VOCABULARY.subClassOf) {
          const nativeSelf =
            this.#rdfReconstructionPolicy.recoversUnusedSelfRestrictions &&
            (await targets.shapeOf(target)).self;
          if (await targets.detachedRestriction(source, target, false))
            return "detached-subclass";
          if (nativeSelf) return "represented";
        }
        if (
          this.#rdfReconstructionPolicy
            .recoversRepeatedClassExpressionAnnotations &&
          (await targets.repeatedExpression(source, predicate.value, target))
        )
          return "repeated-expression";
      },
      reportReifiedTarget: (match, source, predicate) => {
        if (!this.#configuration.collectWarnings) return;
        if (match === "detached-subclass")
          warnDetachedSubclassAnnotation(this.#diagnostics, source);
        else if (match === "repeated-expression")
          warnRepeatedClassAnnotation(this.#diagnostics, source, predicate);
      },
      prepareConditionalEffects: scope.prepareConditionalEffects,
      classExpression: (term) => this.#classExpression(term, 0),
      dataRange: (term) => this.#dataRange(term, 0),
      namedClassAxiom: (event, redispatch, operand) => {
        const predicate = event.predicate.term.value;
        const live = scope.validateLiveResource(event);
        if (!live && !redispatch) {
          if (
            (predicate === OWL_VOCABULARY.unionOf ||
              predicate === OWL_VOCABULARY.intersectionOf) &&
            scope.liveLists.typedAs(event.object.term, "data range")
          )
            throw new OWLSyntaxError(
              "An RDF data range list cannot also supply class expressions",
            );
          return;
        }
        const edge = scope.admittedRow(event);
        if (!live || this.#consume(edge))
          return this.#owl1CompatibleNamedClassAxiom(edge, false, operand);
      },
      classDisjointness: async (event, redispatch, buildDisjointPair) => {
        const live = scope.validateLiveResource(event);
        if (!live && !redispatch) return;
        const edge = scope.admittedRow(event);
        let axiom;
        if (edge.predicate.value === OWL_VOCABULARY.disjointWith) {
          const left = await this.#classExpression(edge.subject, 0);
          const right = await this.#classExpression(edge.object, 0);
          axiom = await buildDisjointPair(left, right);
        } else {
          const owner = await this.#classExpression(edge.subject, 0);
          const list = await this.#classExpressionList(edge, 1);
          const operation = "getOWLDisjointUnionAxiom";
          requireListArity(list.members, 2, OWL_VOCABULARY.disjointUnionOf);
          const projection = await scope.memberProjection(
            list,
            operation,
            owner,
          );
          if (!projection?.bare)
            await requireDistinctListArity(
              list.members,
              2,
              OWL_VOCABULARY.disjointUnionOf,
              this.#execution,
              projection?.logicalIdentity,
            );
          axiom = projectListAxiom(
            projection,
            undefined,
            scope.annotations(),
            (annotations) =>
              this.#dataFactory.getOWLDisjointUnionAxiom(
                owner,
                projection?.inputs ?? list.members,
                annotations,
              ),
          );
        }
        if (live) this.#consume(edge);
        return axiom;
      },
      translatedClass: (term) => this.#classExpressionCache.has(termKey(term)),
      translatedRecognizedClass: (term) => {
        const key = termKey(term);
        return (
          this.#classExpressionCache.has(key) &&
          !this.#javaRecoveredClasses?.has(key)
        );
      },
      listAxiomMembers: async (event, individuals) => {
        const edge = scope.admittedRow(event);
        if (!individuals) return this.#classExpressionList(edge, 0);
        return this.#typedList(
          edge,
          (item) =>
            item.termType === "Literal"
              ? OMIT_TYPED_MEMBER
              : this.#typedIndividual(item),
          "individual",
          0,
        );
      },
    };
  }

  async scopedRuleVisitor(scope, remapped) {
    if (!this.#scopedExpressions)
      this.#prepareScopedExpressions(scope, remapped);
    const { variables, reifiers } = scope;
    const bindings = new Map();
    for (const type of variables) {
      if (type.subject.termType === "NamedNode") {
        bindings.set(type.subject.value, undefined);
      }
      const turn = this.#execution.cooperate();
      if (turn) await turn;
    }
    // Direct literal rule annotations cannot themselves carry annotations.
    // Leave the reifiers intact for the later owner-specific phase.
    const nested = new Set();
    for (const { term } of reifiers) {
      const turn = this.#execution.cooperate();
      if (turn) await turn;
      const preparation = this.#read.ensurePrepared(term);
      if (preparation) await preparation;
      let marker;
      for (const { object } of this.#outgoing(term, RDF_VOCABULARY.type)) {
        const pause = this.#execution.cooperate();
        if (pause) await pause;
        if (
          object.termType !== "NamedNode" ||
          !REIFICATION_TYPE_VALUES.includes(object.value)
        )
          continue;
        marker = object.value;
        if (marker === OWL_VOCABULARY.Axiom) break;
      }
      if (!marker) continue;
      const fields = this.#read.authoredReifierFields(
        term,
        marker === OWL_VOCABULARY.Axiom,
      );
      if (fields?.target.termType === "Literal")
        nested.add(
          this.#reificationKey(fields.source, fields.property, fields.target),
        );
    }
    return this.#ruleVisitor(bindings, nested, scope, remapped);
  }

  async #readSwrlRules(ruleTypes, variables) {
    const visit = this.#ruleVisitor(variables);
    for (const type of ruleTypes) await visit(type);
  }

  #ruleVisitor(
    variables,
    nested = this.#annotationReifications,
    scope,
    remapped = false,
  ) {
    const ruleCategory = scope?.ruleCategory;
    const lists = new Map();
    const atoms = new Map();
    const { prepareSide, buildRule } = createSwrlRdfRuleBuilder();
    const empty = prepareSide([]);
    let visited = 0;
    const checkpoint = () => {
      visited += 1;
      if (visited % CHECK_INTERVAL === 0)
        return this.#execution.cooperateBatch();
    };
    return async (type, validateOnly = false) => {
      const subject = type.subject;
      const preparation = this.#read.ensurePrepared?.(subject);
      if (preparation) await preparation;
      // The Java streaming handler already completed the rule type.
      const claimed = this.#claimScopedRow ? [] : [type];
      const annotations = [];
      const payload = validateOnly
        ? []
        : scope
          ? scope.payload(subject)
          : this.#outgoing(subject);
      for (const row of payload) {
        const yielded = row ? checkpoint() : this.#execution.cooperateBatch();
        if (yielded) await yielded;
        if (!row) continue;
        const predicate = row.predicate.value;
        if (
          !remapped &&
          (predicate === RDF_VOCABULARY.type ||
            predicate === SWRL.body ||
            predicate === SWRL.head)
        )
          continue;
        if (isSwrlStructuralProperty(predicate))
          this.#unsupportedRuleMember(predicate, subject);
        if (remapped && !scope.allowsLiteral(row.predicate)) continue;
        // A conflict decision is local to this payload. Logical roles stay
        // available to class predicates and independent ordinary assertions.
        const category = ruleCategory?.(predicate);
        if (row.object.termType !== "Literal") {
          if (ruleCategory) {
            // Only a declared or built-in annotation role claims a resource.
            // Ordinary dispatch tests the interned predicate's Java namespace.
            if (category !== "annotation") continue;
          } else if (
            !this.#annotationPropertyIris.has(predicate) &&
            (predicate.startsWith(OWL_NAMESPACE) ||
              predicate.startsWith(RDFS_NAMESPACE) ||
              predicate.startsWith(RDF_NAMESPACE))
          )
            continue;
        }
        if (
          category !== undefined
            ? category !== "annotation"
            : scope
              ? scope.hasRole("object", row.predicate) ||
                scope.hasRole("data", row.predicate)
              : this.#objectPropertyIris.has(predicate) ||
                this.#dataPropertyIris.has(predicate)
        )
          continue;
        const key = this.#reificationKey(subject, row.predicate, row.object);
        if (
          row.object.termType !== "Literal" ||
          nested.has(key) ||
          this.#axiomReifications.has(key)
        )
          this.#unsupportedRuleMember(predicate, subject);
        const property = this.#annotationProperty(row.predicate, category);
        if (scope) await this.#execution.afterFactoryCall(property);
        const value = scope
          ? scope.claimLiteral(subject, row)
          : this.#annotationValue(row.object);
        const annotation = this.#dataFactory.getOWLAnnotation(property, value);
        if (scope) await this.#execution.afterFactoryCall(annotation);
        annotations.push(annotation);
        if (!scope) claimed.push(row);
      }
      const side = async (predicate) => {
        const redirected = scope?.xmlOwner(subject);
        const edge = redirected
          ? scope.ruleSide(subject, predicate, validateOnly)
          : scope && !remapped
            ? scope.field(subject, predicate, true)
            : this.#exactlyZeroOrOne(subject, predicate);
        if (!edge) return empty;
        if (!redirected) claimed.push(edge);
        const authoredEdge = this.#authoredRow(edge);
        const key = this.#termIndexKey(authoredEdge.object);
        if (!lists.has(key)) {
          // A complete head can be shared by both readers. Distinct heads
          // still compete for each cell in the document ownership table.
          if (scope && !scope.heads.has(key))
            scope.heads.set(key, authoredEdge);
          const items = await this.#rdfList(
            edge,
            async (atom) => {
              const key = this.#termIndexKey(atom);
              let value = atoms.get(key);
              if (value === undefined) {
                value = await this.#readSwrlAtom(
                  atom,
                  claimed,
                  variables,
                  checkpoint,
                  remapped ? undefined : scope,
                );
                atoms.set(key, value);
              }
              return value;
            },
            scope ? scope.heads.get(key) : authoredEdge,
            async (cell, first, rest) => {
              claimed.push(first, rest);
              for (const row of this.#outgoing(cell, RDF_VOCABULARY.type)) {
                const yielded = checkpoint();
                if (yielded) await yielded;
                if (
                  (!scope || row.object.termType === "NamedNode") &&
                  (row.object.value === SWRL.AtomList ||
                    row.object.value === RDF_NAMESPACE + "List")
                )
                  claimed.push(row);
              }
            },
          );
          this.#execution.check();
          lists.set(key, items.length ? prepareSide(items) : empty);
        }
        return lists.get(key);
      };
      // In the released reader a head constructor can establish class
      // membership needed by a later body. Preserve each side's own order.
      let head;
      if (scope) head = await side(SWRL.head);
      const body = await side(SWRL.body);
      if (!scope) head = await side(SWRL.head);
      this.#execution.check();
      // Turtle's named rule has a fresh consumer owner. Its source links
      // remain ordinary statements. Validate the authored operands and
      // limits without transferring those links into the remapped rule.
      const rule = remapped
        ? buildRule(empty, empty, annotations)
        : buildRule(body, head, annotations);
      this.#swrlRuleSides.add(rule.body);
      this.#swrlRuleSides.add(rule.head);
      for (const row of claimed) {
        this.#consume(row);
        const yielded = checkpoint();
        if (yielded) await yielded;
      }
      this.#execution.check();
      if (!validateOnly) {
        const admission = this.#transaction.addAxiom(rule);
        if (admission instanceof Promise) await admission;
      }
      const pause = this.#execution.cooperate();
      if (pause) await pause;
    };
  }

  async #readSwrlAtom(atom, claimed, variables, checkpoint, live) {
    const preparation = this.#read.ensurePrepared?.(atom);
    if (preparation) await preparation;
    let typeRow;
    for (const row of this.#outgoing(atom, RDF_VOCABULARY.type)) {
      const yielded = checkpoint();
      if (yielded) await yielded;
      if (
        row.object.termType === "NamedNode" &&
        row.object.value.startsWith(SWRL_NAMESPACE)
      ) {
        if (typeRow) {
          typeRow = undefined;
          break;
        }
        typeRow = row;
      }
    }
    if (!typeRow)
      throw new OWLSyntaxError("Expected one SWRL atom type", {
        subject: atom.value,
      });
    const type = typeRow.object.value;
    const isClass = type === SWRL.ClassAtom;
    const isProperty = type === SWRL.IndividualPropertyAtom;
    if (
      !isClass &&
      !isProperty &&
      type !== SWRL.SameIndividualAtom &&
      type !== SWRL.DifferentIndividualsAtom
    )
      this.#unsupportedRuleMember(type, atom);
    claimed.push(typeRow);
    const predicateField = isClass
      ? SWRL.classPredicate
      : isProperty
        ? SWRL.propertyPredicate
        : undefined;
    for (const row of this.#outgoing(atom)) {
      const yielded = checkpoint();
      if (yielded) await yielded;
      const p = row.predicate.value;
      if (
        isSwrlStructuralProperty(p) &&
        p !== predicateField &&
        p !== SWRL.argument1 &&
        (isClass || p !== SWRL.argument2) &&
        (!live || live.hasField(atom, p))
      )
        throw new OWLSyntaxError("Unexpected field on a SWRL atom", {
          subject: atom.value,
          predicate: p,
        });
    }
    const field = (predicate) => {
      const row = live
        ? live.field(atom, predicate, false)
        : this.#exactlyOne(atom, predicate);
      claimed.push(row);
      return row.object;
    };
    const predicate = predicateField ? field(predicateField) : undefined;
    if (
      predicate &&
      predicate.termType !== "NamedNode" &&
      !(isClass && predicate.termType === "BlankNode")
    )
      this.#unsupportedRuleMember("SWRLComplexPredicate", atom);
    const variable = (property) => {
      const arg = field(property);
      if (arg.termType !== "NamedNode" || !variables.has(arg.value))
        this.#unsupportedRuleMember("SWRLConstant", atom);
      let value = variables.get(arg.value);
      if (value === undefined) {
        value = swrlVariable(this.#iri.create(arg.value));
        variables.set(arg.value, value);
      }
      return value;
    };
    const first = variable(SWRL.argument1);
    if (isClass) {
      const expression =
        predicate.termType === "NamedNode"
          ? this.#dataFactory.getOWLClass(this.#iri.create(predicate.value))
          : await this.#classExpression(predicate, 0, Boolean(live));
      if (this.#scopedExpressions)
        await this.#execution.afterFactoryCall(expression);
      return swrlClassAtom(expression, first);
    }
    const second = variable(SWRL.argument2);
    if (isProperty)
      return swrlObjectPropertyAtom(
        this.#scopedExpressions
          ? (await this.#scopedExpressions.objectProperty(predicate, 0)).value
          : this.#dataFactory.getOWLObjectProperty(
              this.#iri.create(predicate.value),
            ),
        first,
        second,
      );
    return type === SWRL.SameIndividualAtom
      ? swrlSameIndividualAtom(first, second)
      : swrlDifferentIndividualsAtom(first, second);
  }

  #authoredRow(row) {
    return (
      this.#scopedExpressions?.authoredRow?.(row) ??
      this.#read.origin?.(row) ??
      row
    );
  }

  #listOwnerEdge(row) {
    const authored = this.#authoredRow(row);
    if (authored === row) return row;
    return {
      subject: authored.subject,
      predicate: row.predicate,
      object: authored.object,
      graph: row.graph,
    };
  }

  async #typedList(edge, decodeItem, kind, depth) {
    const evaluation = { kind, depth, physicalCount: 0 };
    const members = await this.#rdfList(
      edge,
      async (item) => {
        evaluation.physicalCount++;
        const member = await decodeItem(item);
        if (member === OMIT_TYPED_MEMBER)
          this.#scopedExpressions.validated = false;
        return member;
      },
      undefined,
      undefined,
      evaluation,
    );
    return (
      evaluation.list ?? { members, physicalCount: evaluation.physicalCount }
    );
  }

  async #liveTypedList(edge, decodeItem, evaluation) {
    const scope = this.#scopedExpressions;
    const lists = scope.liveLists;
    const head = edge.object;
    const authoredHead = this.#authoredRow(edge).object;
    const shared = lists.shared(head);
    if (shared) {
      if (shared.members.length && shared.kind !== evaluation.kind)
        throw new OWLSyntaxError(
          "Shared RDF list has incompatible typed members",
        );
      if (shared.height !== undefined)
        this.#checkCachedDepth(evaluation.depth, shared.height);
      await scope.reuseListEffects(shared);
      scope.validated &&= Boolean(shared.proven);
      evaluation.physicalCount = shared.physicalCount;
      evaluation.list = shared;
      return shared.members;
    }
    // The prospective child depth is not a visited depth for an empty list.
    const previous = this.#beginScopedExpression(-1);
    const finishEffects = scope.beginListEffects(evaluation.kind);
    const admitted = scope.admittedLists?.();
    let result;
    try {
      result = await lists.read(
        head,
        async (item) => {
          const value = await decodeItem(item);
          await this.#execution.afterFactoryCall(value);
          return value === OMIT_TYPED_MEMBER ? undefined : value;
        },
        authoredHead,
        {
          visitCell: (cell) => {
            admitted?.cell(cell.term);
          },
          hasNamedLinks: (value) =>
            admitted
              ? admitted.hasNamedLinks(value)
              : lists.hasNamedLinks(value),
          diagnostics: scope.listDiagnostics,
        },
      );
      result.kind = evaluation.kind;
      if (scope.deepest >= evaluation.depth)
        result.height = scope.deepest - evaluation.depth;
      result.proven = scope.validated && scope.canProve();
      lists.recordKind(head, evaluation.kind);
      evaluation.physicalCount = result.physicalCount;
      evaluation.list = result;
      return result.members;
    } finally {
      scope.deepest = Math.max(scope.deepest, previous.deepest);
      scope.validated =
        previous.validated && scope.validated && Boolean(result);
      if (finishEffects) await finishEffects(result);
    }
  }

  async #rdfList(edge, decodeItem, owner, claimCell, evaluation) {
    if (evaluation && this.#scopedExpressions?.liveLists)
      return this.#liveTypedList(edge, decodeItem, evaluation);
    const authoredHead = this.#authoredRow(edge).object;
    if (
      authoredHead.termType === "NamedNode" &&
      authoredHead.value === RDF_VOCABULARY.nil
    )
      return [];
    const release = this.#scopedExpressions?.beginList?.(authoredHead);
    try {
      return await this.#walkRdfList(
        edge,
        authoredHead,
        decodeItem,
        owner ?? quadKey(this.#listOwnerEdge(edge)),
        claimCell,
      );
    } finally {
      release?.();
    }
  }

  async #walkRdfList(edge, authoredHead, decodeItem, owner, claimCell) {
    const admitted = this.#scopedExpressions?.admittedLists?.();
    let authored = authoredHead;
    const result = [];
    const path = new Set();
    let node = edge.object;
    while (!(
      authored.termType === "NamedNode" && authored.value === RDF_VOCABULARY.nil
    )) {
      if (node.termType !== "BlankNode") {
        if (!admitted && authored.termType === "NamedNode" && path.size) {
          const preparation = this.#read.ensurePrepared?.(authored);
          if (preparation) await preparation;
        }
        const isUnstructuredNamedTerminator =
          authored.termType === "NamedNode" &&
          path.size > 0 &&
          (admitted
            ? !admitted.hasNamedLinks(authored.value)
            : this.#outgoing(authored, RDF_VOCABULARY.first).length === 0 &&
              this.#outgoing(authored, RDF_VOCABULARY.rest).length === 0);
        const diagnostics = this.#scopedExpressions
          ? this.#scopedExpressions.listDiagnostics?.()
          : this.#diagnostics;
        recoverListTerminator(
          authored,
          path.size > 0,
          isUnstructuredNamedTerminator,
          this.#configuration,
          diagnostics,
          this.#configuration.collectWarnings && diagnostics !== undefined,
        );
        break;
      }
      const key = this.#termIndexKey(node);
      if (path.has(key)) {
        throw new OWLSyntaxError("Cyclic RDF list");
      }
      path.add(key);
      const claim = this.#scopedExpressions?.claimListCell;
      if (claim) {
        claim(node, authoredHead, owner);
      } else {
        const existingOwner = this.#listOwners.get(key);
        if (existingOwner !== undefined && existingOwner !== owner) {
          throw new OWLSyntaxError(
            "Shared or crossed RDF list tails are not allowed",
          );
        }
        this.#listOwners.set(key, owner);
      }
      // Physical cells, including omitted members, own the caller's budget.
      this.#checkRdfListLength(path.size);
      let member;
      if (admitted) {
        const { first, rest, authoredRest } = admitted.cell(node);
        member = await decodeItem(first);
        node = rest;
        authored = authoredRest;
      } else {
        this.#scopedExpressions?.checkCell(node);
        const preparation = this.#read.ensurePrepared?.(node);
        if (preparation) await preparation;
        const first = this.#exactlyOne(node, RDF_VOCABULARY.first);
        const rest = this.#exactlyOne(node, RDF_VOCABULARY.rest);
        if (claimCell) await claimCell(node, first, rest);
        else {
          this.#consume(first);
          this.#consume(rest);
        }
        member = await decodeItem(first.object);
        node = rest.object;
        authored = this.#authoredRow(rest).object;
      }
      if (member !== OMIT_TYPED_MEMBER) result.push(member);
      if (path.size % CHECK_INTERVAL === 0) {
        const yielded = this.#execution.cooperateBatch();
        if (yielded) await yielded;
      }
    }
    return result;
  }

  #exactlyOne(
    subject,
    predicate,
    matches = this.#outgoing(subject, predicate),
  ) {
    requireSingleTriple(predicate, matches.length);
    return matches[0];
  }

  #constructorOutgoing(subject, predicate, literal) {
    const read = this.#scopedExpressions?.constructorRead ?? this.#read;
    return read.outgoing(subject, predicate, literal);
  }

  #consumeConstructorTypes(subject, types) {
    const consume = this.#scopedExpressions?.consumeConstructorTypes;
    if (consume) return consume(subject, types);
    const read = this.#scopedExpressions?.constructorRead ?? this.#read;
    // These claims follow classification. They cannot validate an operand.
    for (const row of read.outgoing(subject, RDF_VOCABULARY.type, false, false))
      if (
        row.object.termType === "NamedNode" &&
        types.includes(row.object.value)
      )
        this.#consume(row);
  }

  #validatedConstructor(kind, key, depth) {
    const selection = this.#scopedExpressions?.borrowConstructor?.(kind, key);
    if (!selection) return undefined;
    this.#checkCachedDepth(depth, selection.height);
    return selection.value;
  }

  #constructorOptional(subject, predicate) {
    return this.#exactlyZeroOrOne(
      subject,
      predicate,
      this.#constructorOutgoing(subject, predicate),
    );
  }

  #exactlyZeroOrOne(
    subject,
    predicate,
    matches = this.#outgoing(subject, predicate),
  ) {
    if (matches.length > 1) {
      throw new OWLSyntaxError(
        `Expected at most one RDF triple for ${predicate}`,
        { observed: matches.length, predicate },
      );
    }
    return matches[0];
  }

  #requireListArity(values, minimum, predicate) {
    return requireListArity(values, minimum, predicate);
  }

  #checkRdfListLength(observed) {
    return checkRdfListLength(this.#configuration, observed);
  }

  #checkExpressionDepth(depth) {
    checkExpressionDepth(this.#configuration, depth);
    if (this.#scopedExpressions)
      this.#scopedExpressions.deepest = Math.max(
        this.#scopedExpressions.deepest,
        depth,
      );
  }

  // Measure the actual syntax path, including cached children and inverses.
  // Normalization can fold an expression, so the resulting OWL value alone
  // cannot establish the remaining depth required at another occurrence.
  #beginScopedExpression(depth) {
    const scope = this.#scopedExpressions;
    if (!scope) return;
    const previous = { deepest: scope.deepest, validated: scope.validated };
    scope.deepest = depth;
    scope.validated = true;
    return previous;
  }

  #endScopedExpression(kind, key, depth, previous, value, cacheHeight = true) {
    const scope = this.#scopedExpressions;
    const height = scope.deepest - depth;
    if (value) {
      if (cacheHeight) scope[kind].set(key, height);
      if (
        scope.validated &&
        scope.canProve() &&
        !scope.completedConstructors[kind].has(key)
      )
        scope.completedConstructors[kind].set(
          key,
          Object.freeze({ value, height }),
        );
    }
    scope.deepest = Math.max(previous.deepest, scope.deepest);
    scope.validated = previous.validated && scope.validated && Boolean(value);
  }

  #checkScopedConstructorHit(kind, key, depth) {
    const scope = this.#scopedExpressions;
    if (!scope) return;
    this.#checkCachedDepth(depth, scope[kind].get(key));
    if (
      scope.completedConstructors &&
      !scope.completedConstructors[kind].has(key)
    )
      scope.validated = false;
  }

  #checkCachedDepth(depth, height) {
    this.#checkExpressionDepth(
      Math.min(depth + height, this.#configuration.maxExpressionDepth + 1),
    );
  }

  #checkAnnotationDepth(depth) {
    return checkAnnotationDepth(this.#configuration, depth);
  }

  #cardinality(term, consumingJava = false) {
    const value = integerValueOfLiteral(
      term,
      this.#configuration.parsingMode === "preserve",
    );
    if (
      value === undefined &&
      this.#configuration.parsingMode === "compatible" &&
      this.#rdfReconstructionPolicy.recoversStringCardinalities &&
      term.termType === "Literal" &&
      term.datatype.value === `${XSD_NAMESPACE}string`
    ) {
      const lexical = consumingJava
        ? javaIntegerLexicalForm(term.value)?.replace(/^\+|^-(?=0+$)/u, "")
        : term.value;
      if (lexical !== undefined && /^[0-9]+$/u.test(lexical)) {
        const recovered = normalizeCardinality(lexical);
        const overflow =
          typeof recovered === "string" || recovered > 2_147_483_647;
        if (consumingJava && (overflow || lexical !== term.value)) {
          // A consuming-only recovery is not a detached validation proof.
          this.#scopedExpressions.validated = false;
          return overflow ? 0 : recovered;
        }
        if (!overflow) return recovered;
      }
    }
    if (value === undefined || value < 0) {
      throw new OWLSyntaxError(
        "OWL cardinalities require a non-negative integer literal",
      );
    }
    if (typeof value === "number" && !Number.isSafeInteger(value)) {
      throw new ResourceLimitError(
        "The OWL cardinality is not a safe integer",
        {
          observed: term.value,
          resource: "cardinality",
        },
      );
    }
    return normalizeCardinality(String(value));
  }

  #booleanLiteral(term) {
    return (
      term.termType === "Literal" &&
      (term.value === "true" || term.value === "1") &&
      term.datatype.value === `${XSD_NAMESPACE}boolean`
    );
  }

  #isDataPropertyTerm(term, selectedCategory) {
    if (selectedCategory !== undefined) return selectedCategory === "data";
    return (
      term.termType === "NamedNode" &&
      (this.#dataPropertyIris.has(term.value) ||
        (this.#localJavaDataRange(term) &&
          !this.#javaAssertionObjectPropertyIris?.has(term.value)))
    );
  }

  #isKnownClassExpressionTerm(term) {
    if (term.termType === "NamedNode") {
      return this.#classIris.has(term.value);
    }
    return (
      term.termType === "BlankNode" &&
      (this.#anonymousClassNodes.has(termKey(term)) ||
        this.#classExpressionCache.has(termKey(term)))
    );
  }

  #isObjectPropertyTerm(term, selectedCategory) {
    if (selectedCategory !== undefined) return selectedCategory === "object";
    return (
      (term.termType === "NamedNode" &&
        (this.#objectPropertyIris.has(term.value) ||
          this.#javaAssertionObjectPropertyIris?.has(term.value))) ||
      term.termType === "BlankNode"
    );
  }

  // Each of the three `rdfs:subPropertyOf` patterns constrains both ends to the
  // same property category, so a triple whose ends sit in different categories
  // matches none of them. It cannot be repaired by moving one end either:
  // section 3.2.1 allows at most one of OPE(x), DPE(x) and AP(x) to be defined
  // for any x, so reading `rdfs:label` as an object property because an object
  // property is declared beneath it would define OPE for an IRI that already
  // has AP.
  //
  // Only named ends are judged. A blank-node object is a property expression
  // such as `owl:inverseOf`, which carries no category of its own.
  #propertyCategoryOf(term) {
    if (term.termType !== "NamedNode") {
      return null;
    }
    if (this.#annotationPropertyIris.has(term.value)) {
      return "annotation";
    }
    if (this.#dataPropertyIris.has(term.value)) {
      return "data";
    }
    return this.#objectPropertyIris.has(term.value) ? "object" : null;
  }

  // Normative compatible recovery discards crossings of the annotation category. ADR 0005
  // has evidence for recovering `data` against `object` - the oracle renders
  // `foaf:mbox_sha1sum` and `sioc:delivered_at`, and FOAF needs the axiom-local
  // reuse to load at all - so that recovery is left exactly as it is. It has no
  // evidence for the annotation pairs, and manufacturing an object property out
  // of an annotation property is what drew `rdfs:label` as a node of its own.
  #isCrossCategorySubProperty(quad) {
    const subject = this.#propertyCategoryOf(quad.subject);
    const object = this.#propertyCategoryOf(quad.object);
    if (!subject || !object || subject === object) {
      return false;
    }
    return subject === "annotation" || object === "annotation";
  }

  #propertyDomainClass(term) {
    if (
      this.#javaAssertionObjectPropertyIris &&
      term.termType === "NamedNode" &&
      this.#isDataRangeTerm(term)
    )
      return this.#dataFactory.getOWLClass(this.#iri.create(term.value));
    return this.#classExpression(term, 0);
  }

  // A Java compatible load retains both authored logical roles for
  // unambiguous uses. Never add the losing role back to the global sets.
  // rdf:type has its own occurrence-sensitive dispatch.
  #hasJavaLogicalPair(term) {
    if (
      !this.#javaPunnedPropertyRoles ||
      term.termType !== "NamedNode" ||
      term.value === RDF_VOCABULARY.type
    )
      return false;
    const roles = this.#javaPunnedPropertyRoles.get(term.value);
    return (
      roles !== undefined && roles.includes("object") && roles.includes("data")
    );
  }

  #hasJavaRangeEvidence(term) {
    return (
      term.termType === "NamedNode" &&
      (this.#javaRangeEvidence?.properties.has(term.value) ||
        this.#javaRangeEvidence?.objects.has(term.value))
    );
  }

  // Direct witnesses can select a local axiom or assertion. They are not
  // extra declarations and cannot reclassify a neighboring property.
  #hasLocalJavaRange(term) {
    return (
      this.#hasJavaRangeEvidence(term) &&
      !this.#knownRoles.get(OWL_VOCABULARY.ObjectProperty).has(term.value) &&
      !this.#knownRoles.get(OWL_VOCABULARY.DatatypeProperty).has(term.value) &&
      !this.#knownRoles.get(OWL_VOCABULARY.AnnotationProperty).has(term.value)
    );
  }

  #localJavaDataRange(term) {
    return (
      this.#hasLocalJavaRange(term) &&
      this.#javaRangeEvidence.properties.has(term.value) &&
      !this.#annotationPropertyIris.has(term.value)
    );
  }

  #hasJavaReifier(quad) {
    return (
      this.#axiomReificationPredicates?.has(quad.predicate.value) &&
      this.#axiomReifications.has(
        this.#reificationKey(quad.subject, quad.predicate, quad.object),
      )
    );
  }

  #trackJavaResource(quad) {
    const { subject, predicate, object } = quad;
    if (
      object.termType === "Literal" ||
      this.#isConsumed(quad) ||
      JAVA_RESTRICTION_OPERANDS.has(predicate.value) ||
      predicate.value === RDF_VOCABULARY.first ||
      predicate.value === RDF_VOCABULARY.rest ||
      (predicate.value === RDFS_VOCABULARY.subClassOf &&
        subject.termType === "NamedNode" &&
        object.termType === "NamedNode") ||
      (predicate.value === RDF_VOCABULARY.type &&
        object.termType === "NamedNode" &&
        (object.value === OWL_VOCABULARY.Restriction ||
          object.value === OWL_VOCABULARY.Thing ||
          ![RDF_NAMESPACE, RDFS_NAMESPACE, OWL_NAMESPACE, XSD_NAMESPACE].some(
            (ns) => object.value.startsWith(ns),
          )))
    )
      return;
    const order = this.#javaResourceOrder;
    const key = this.#termIndexKey(subject);
    // The graph provider can enumerate by subject. Retain the first
    // pending source occurrence and the final lookup in authored order.
    const ordinal = this.#read.sourceOrdinalOf?.(quad) ?? order.position++;
    const current = order.subjects.get(key) ?? { first: ordinal };
    current.first = Math.min(ordinal, current.first);
    order.subjects.set(key, current);
    if (ordinal > order.last) {
      order.last = ordinal;
      order.lastSubject = current;
    }
  }

  #javaChainPrecedes(owner, member) {
    if (!this.#javaResourceOrder || member.termType !== "NamedNode")
      return false;
    const order = this.#javaResourceOrder;
    const { subjects } = order;
    const from = subjects.get(this.#termIndexKey(owner));
    const to = subjects.get(this.#termIndexKey(member));
    if (!from || !to) return false;
    // computeIfAbsent grows the table before a lookup, even for an
    // existing subject. Only the size before the last lookup matters.
    if (!order.capacity) {
      const previous =
        subjects.size - Number(order.lastSubject.first === order.last);
      order.capacity = 16;
      while (previous > order.capacity * 0.75) order.capacity *= 2;
    }
    const { capacity } = order;
    // An ordinary chain contributes its member roles at the owner's
    // dispatch, unlike the earlier AllDisjointProperties handler.
    const left = (from.bucket ??= javaResourceBucket(
      owner.value,
      capacity,
      this.#execution,
    ));
    const right = (to.bucket ??= javaResourceBucket(
      member.value,
      capacity,
      this.#execution,
    ));
    // computeIfAbsent inserts at the head of an ordinary bucket.
    return left === right ? from.first >= to.first : left < right;
  }

  #recordJavaLogicalRole(term, role) {
    if (!this.#javaRangeEvidence || term.termType !== "NamedNode") return;
    if (this.#javaHasLogicalRole(term, role)) return;
    const members = (this.#javaRangeEvidence.logicalRoles ??= {
      object: new Set(),
      data: new Set(),
    });
    members[role].add(term.value);
  }

  // TripleHandlers reads logical roles before emitting domains and
  // functional axioms. A fallback object expression inside a restriction
  // does not type its property. Actual ranges and streaming datatype
  // existentials do, independently of the declaration of the property.
  #javaPropertyAxiomRoles(quad) {
    const term = quad.subject;
    if (!this.#javaAssertionObjectPropertyIris || term.termType !== "NamedNode")
      return undefined;
    return {
      object:
        this.#javaHasLogicalRole(term, "object") ||
        this.#javaRangeEvidence.objectUses?.has(term.value) ||
        (this.#javaResourceOrder?.chainMembers.has(term.value) &&
          !this.#hasJavaReifier(quad)),
      data: this.#javaHasLogicalRole(term, "data"),
    };
  }

  #javaHasLogicalRole(term, role) {
    this.#execution.checkEach();
    if (term.termType === "BlankNode") return role === "object";
    if (term.termType !== "NamedNode") return false;
    if (this.#javaRangeEvidence?.logicalRoles?.[role].has(term.value))
      return true;
    if (
      role === "data" &&
      this.#javaRangeEvidence?.existentials?.has(term.value)
    )
      return true;
    const roles = this.#javaPunnedPropertyRoles?.get(term.value);
    if (roles) return roles.includes(role);
    if (
      role === "data" &&
      !this.#annotationPropertyIris.has(term.value) &&
      this.#javaRangeEvidence?.properties.has(term.value)
    )
      return true;
    return (
      role === "object"
        ? this.#javaAssertionObjectPropertyIris
        : (this.#javaAssertionDataPropertyIris ?? this.#dataPropertyIris)
    ).has(term.value);
  }

  #javaTypeLink(subject, object) {
    return (
      this.#javaTypeLinkRoles &&
      (object.value === RDF_VOCABULARY.type ||
        subject.value === RDF_VOCABULARY.type)
    );
  }

  #hasJavaSubPropertyConflict({ subject, object }) {
    if (subject.termType !== "NamedNode" || object.termType !== "NamedNode")
      return false;
    if (this.#javaTypeLink(subject, object)) return true;
    const known = this.#javaRangeEvidence?.logicalRoles;
    if (
      known &&
      [subject, object].some(
        (t) => known.object.has(t.value) || known.data.has(t.value),
      )
    )
      return true;
    if (
      this.#javaRangeEvidence?.existentials?.has(subject.value) ||
      this.#javaRangeEvidence?.existentials?.has(object.value)
    )
      return true;
    if (this.#hasLocalJavaRange(subject) || this.#hasLocalJavaRange(object))
      return true;
    const subRole = this.#propertyCategoryOf(subject);
    const superRole = this.#propertyCategoryOf(object);
    if (!subRole || !superRole) return false;
    return (
      this.#javaPunnedPropertyRoles?.has(subject.value) ||
      this.#javaPunnedPropertyRoles?.has(object.value) ||
      subRole !== superRole
    );
  }

  #javaSubPropertyAxiom({ subject, object }) {
    // Intersect all roles accumulated at each endpoint before falling back
    // to the superproperty's preferred role. A later existential may add a
    // data role without removing earlier object evidence.
    const logicalRoles = ["object", "data"];
    const replay = this.#javaTypeLink(subject, object);
    const roles = (term) =>
      replay
        ? logicalRoles.filter((role) =>
            this.#javaTypeLinkRoles[role].has(term.value),
          )
        : logicalRoles.filter(
            (role) =>
              this.#javaHasLogicalRole(term, role) ||
              (role === "object" &&
                this.#javaRangeEvidence?.resolvedObjects.has(term.value) &&
                !this.#annotationPropertyIris.has(term.value)),
          );
    const left = this.#iri.create(subject.value),
      right = this.#iri.create(object.value);
    const factory = this.#dataFactory;
    const sub = roles(subject),
      sup = roles(object);
    const role =
      logicalRoles.find((kind) => sub.includes(kind) && sup.includes(kind)) ??
      logicalRoles.find((kind) => sup.includes(kind)) ??
      "annotation";
    if (role === "object") {
      return factory.getOWLSubObjectPropertyOfAxiom(
        factory.getOWLObjectProperty(left),
        factory.getOWLObjectProperty(right),
      );
    }
    if (role === "data")
      return factory.getOWLSubDataPropertyOfAxiom(
        factory.getOWLDataProperty(left),
        factory.getOWLDataProperty(right),
      );
    if (!this.#configuration.loadAnnotationAxioms) return undefined;
    return factory.getOWLSubAnnotationPropertyOfAxiom(
      factory.getOWLAnnotationProperty(left),
      factory.getOWLAnnotationProperty(right),
    );
  }

  #isAnnotationPropertyTerm(term, selectedCategory) {
    if (selectedCategory !== undefined)
      return selectedCategory === "annotation";
    return (
      term.termType === "NamedNode" &&
      this.#annotationPropertyIris.has(term.value)
    );
  }

  #isDataRangeTerm(term) {
    return (
      (term.termType === "NamedNode" &&
        (this.#datatypeIris.has(term.value) ||
          term.value.startsWith(XSD_NAMESPACE))) ||
      (term.termType === "BlankNode" &&
        this.#anonymousDataRangeNodes.has(termKey(term)))
    );
  }

  #annotationValue(term) {
    switch (term.termType) {
      case "NamedNode":
        return this.#iri.create(term.value);
      case "BlankNode":
        return this.#dataFactory.getOWLAnonymousIndividual(
          term.value,
          this.#documentScope,
        );
      case "Literal":
        return term.language
          ? this.#dataFactory.getOWLLiteral(term.value, term.language)
          : this.#dataFactory.getOWLLiteral(
              term.value,
              this.#iri.create(term.datatype.value),
            );
      default:
        throw new OWLSyntaxError("Invalid OWL annotation value", {
          termType: term.termType,
        });
    }
  }

  // These keys never leave this graph's reconstruction. Source locations,
  // diagnostics and role proofs keep their original, dataset-independent spelling.
  #termIndexKey(term) {
    return this.#read.termId?.(term) ?? termKey(term);
  }

  #reificationKey(subject, predicate, object) {
    // Only the scoped comparison uses converted literal equality. Never
    // substitute the representative spelling in a constructor or validator.
    if (this.#scopedExpressions && object.termType === "Literal")
      object = this.#scopedExpressions.literalRepresentative(object);
    if (this.#read.termId) {
      const s = this.#read.termId(subject);
      const p = this.#read.termId(predicate);
      const o = this.#read.termId(object);
      if (s !== undefined && p !== undefined && o !== undefined)
        return `${s}/${p}/${o}`;
    }
    return tripleKey(subject, predicate, object);
  }

  #consume(quad) {
    if (this.#claimScopedRow) return this.#claimScopedRow(quad);
    const key = this.#consumptionKey(quad);
    if (typeof key === "number") this.#consumedRows[key] = 1;
    else this.#consumed.add(key);
  }

  #isConsumed(quad) {
    const key = this.#consumptionKey(quad);
    return typeof key === "number"
      ? Boolean(this.#consumedRows[key])
      : this.#consumed.has(key);
  }

  #consumptionKey(quad) {
    const row = this.#read.rowOf?.(quad);
    if (row !== undefined) return row;
    let key = this.#consumptionKeys.get(quad);
    if (key === undefined) {
      // The projected dataset is private and read-only. RDF/JS requires Term
      // and Quad fields to be treated as immutable, as the prepared read view
      // already assumes. Cache encodings, not equality: distinct equal quads
      // still reach the same value-keyed consumed Set. Nothing escapes a pass.
      key = consumptionKey(quad);
      this.#consumptionKeys.set(quad, key);
    }
    return key;
  }

  #javaClassOnlyOperand(term) {
    if (this.#isJavaRdfTypeDatatype(term)) return false;
    if (term.termType === "NamedNode") {
      const entry = this.#propertyEvidenceIndex().NamedNode.get(term.value);
      return (
        !entry?.isDatatype &&
        (this.#knownRoles.get(OWL_VOCABULARY.Class).has(term.value) ||
          entry?.isClass)
      );
    }
    return (
      term.termType === "BlankNode" &&
      (this.#isKnownClassExpressionTerm(term) ||
        this.#outgoing(term, OWL_VOCABULARY.complementOf).length > 0 ||
        typedRestrictionRange(this.#read, this.#execution, term))
    );
  }

  #javaDirectDataRange(range) {
    if (range.termType === "BlankNode")
      return (
        this.#categoryForRange(range, this.#propertyEvidenceIndex()) === "data"
      );
    return (
      this.#isJavaRdfTypeDatatype(range) ||
      this.#propertyEvidenceIndex().NamedNode.get(range.value)?.isDatatype ||
      this.#javaRangeEvidence.definitions.has(range.value)
    );
  }

  #javaClassRange(term) {
    if (term.termType === "BlankNode")
      return (
        this.#categoryForRange(term, this.#propertyEvidenceIndex()) === "object"
      );
    return (
      this.#isKnownClassExpressionTerm(term) ||
      this.#knownRoles.get(OWL_VOCABULARY.Class).has(term.value) ||
      this.#propertyEvidenceIndex().NamedNode.get(term.value)?.isClass ||
      (term.value === RDFS_NAMESPACE + "Resource" &&
        !this.#javaDirectDataRange(term))
    );
  }

  // Replay only role-bearing statements. A property inherits a class or
  // datatype when it encounters a known target. An unknown target can in
  // turn inherit the property's current role, with class taking priority.
  #replayJavaRangeEvidence() {
    const { shared, properties } = this.#javaRangeEvidence;
    const classes = new Set(),
      datatypes = new Set();
    const predicates = [
      RDFS_VOCABULARY.range,
      OWL_VOCABULARY.complementOf,
      OWL_VOCABULARY.datatypeComplementOf,
      OWL_VOCABULARY.onDatatype,
    ];
    const imported = this.#javaImportedSignature?.(() =>
      this.#execution.checkEach(),
    );
    if (imported) predicates.push(OWL_VOCABULARY.imports);
    for (const { subject, predicate, object } of this.#read.sourceQuads({
      predicates,
      typeValues: [
        OWL_VOCABULARY.Class,
        RDFS_VOCABULARY.Class,
        OWL_VOCABULARY.Restriction,
        RDFS_VOCABULARY.Datatype,
        OWL_VOCABULARY.DataRange,
      ],
    })) {
      this.#execution.checkEach();
      if (!SUBJECT_TERM_TYPES.has(object.termType)) continue;
      const key = this.#termIndexKey(subject);
      if (predicate.value === RDF_VOCABULARY.type) {
        if (object.termType !== "NamedNode") continue;
        if (
          object.value === RDFS_VOCABULARY.Datatype ||
          object.value === OWL_VOCABULARY.DataRange
        )
          datatypes.add(key);
        else classes.add(key);
      } else if (
        predicate.value === OWL_VOCABULARY.imports &&
        object.termType === "NamedNode"
      ) {
        for (const { kind, iri } of imported(object.value)) {
          this.#execution.checkEach();
          if (kind !== OWLObjectKind.CLASS && kind !== OWLObjectKind.DATATYPE)
            continue;
          (kind === OWLObjectKind.CLASS ? classes : datatypes).add(
            this.#termIndexKey(rdfDataFactory.namedNode(iri.value)),
          );
        }
      } else if (predicate.value === OWL_VOCABULARY.complementOf)
        classes.add(key);
      else if (
        predicate.value === OWL_VOCABULARY.datatypeComplementOf ||
        (predicate.value === OWL_VOCABULARY.onDatatype &&
          object.termType === "NamedNode" &&
          this.#propertyEvidenceIndex()[subject.termType].get(subject.value)
            ?.isDatatype)
      )
        datatypes.add(key);
      else if (
        predicate.value === RDFS_VOCABULARY.range &&
        subject.termType === "NamedNode"
      ) {
        const target = this.#termIndexKey(object);
        const named = object.termType === "NamedNode";
        if (
          classes.has(target) ||
          (named &&
            (object.value === OWL_VOCABULARY.Thing ||
              object.value === OWL_VOCABULARY.Nothing))
        )
          classes.add(key);
        else if (
          datatypes.has(target) ||
          (named && JAVA_RDF_DATATYPES.has(object.value))
        ) {
          datatypes.add(key);
          if (
            subject.value === RDF_VOCABULARY.type &&
            named &&
            shared.has(object.value)
          )
            this.#javaRangeEvidence.directType = true;
        } else if (classes.has(key)) classes.add(target);
        else if (datatypes.has(key) && properties.has(subject.value)) {
          datatypes.add(target);
          if (named) shared.add(object.value);
        }
      }
    }
  }

  // Resolve named fillers against the declarations and direct ranges in
  // this interpreter's complete closure. Expression construction can add
  // inferred classes and datatypes later, but cannot change this evidence.
  #collectJavaRangeEvidence() {
    const index = this.#propertyEvidenceIndex();
    this.#javaRangeEvidence = rangeEvidence();
    const { shared, properties, objects } = this.#javaRangeEvidence;
    const steps = collectRangeSiblings(
      index,
      this.#execution,
      this.#javaRangeEvidence,
      {
        data: (term) => this.#javaDirectDataRange(term),
        cls: (term) => this.#javaClassRange(term),
        classOnly: (term) => this.#javaClassOnlyOperand(term),
        replay: () => this.#replayJavaRangeEvidence(),
      },
    );
    while (!steps.next().done) this.#execution.check();
    // A named range with no datatype evidence is an object range. Delay
    // that fallback until all independent datatype siblings are known.
    const resolvedData = new Set(),
      resolvedObjects = new Set();
    for (const [
      iri,
      { ranges, usedAsRestrictionProperty, related },
    ] of index.NamedNode) {
      this.#execution.checkEach();
      if (iri === RDF_VOCABULARY.type) continue;
      if (related.length) this.#javaRangeEvidence.propertyLinks = true;
      if (usedAsRestrictionProperty)
        this.#javaRangeEvidence.localRestrictions = true;
      if (related.length && properties.has(iri) && objects.has(iri))
        (this.#javaRangeEvidence.linkedRanges ??= new Set()).add(iri);
      for (const range of ranges) {
        this.#execution.checkEach();
        if (properties.has(iri)) {
          const role = this.#categoryForRange(range, index, iri);
          if (role === "data") resolvedData.add(iri);
          else if (role === "object") resolvedObjects.add(iri);
          continue;
        }
        if (range.termType === "NamedNode" && !shared.has(range.value)) {
          objects.add(iri);
          resolvedObjects.add(iri);
          break;
        }
      }
    }
    this.#javaRangeEvidence.properties = resolvedData;
    this.#javaRangeEvidence.resolvedObjects = resolvedObjects;
  }

  #javaNamedRangeRole(term, property, inherited) {
    if (!this.#javaRangeEvidence || term.termType !== "NamedNode")
      return undefined;
    const iri = term.value;
    const evidence = this.#propertyEvidenceIndex().NamedNode.get(iri);
    const data =
      this.#isJavaRdfTypeDatatype(term) ||
      evidence?.isDatatype ||
      this.#javaRangeEvidence.definitions.has(iri);
    const cls =
      (iri === RDFS_NAMESPACE + "Resource" && !data) ||
      this.#knownRoles.get(OWL_VOCABULARY.Class).has(iri) ||
      evidence?.isClass;
    const objectProperty = this.#knownRoles
      .get(OWL_VOCABULARY.ObjectProperty)
      .has(property);
    const dataProperty = this.#knownRoles
      .get(OWL_VOCABULARY.DatatypeProperty)
      .has(property);
    if (cls) {
      return data &&
        (dataProperty || inherited?.data) &&
        !(objectProperty || inherited?.object)
        ? "data"
        : "object";
    }
    if (data) return "data";
    // Sharing applies only to actual range targets. A property's unrelated
    // existential filler does not inherit the role of its range.
    if (!this.#javaRangeEvidence.shared.has(iri)) return "object";
    if (
      property !== RDF_VOCABULARY.type &&
      objectProperty &&
      !dataProperty &&
      !this.#javaRangeEvidence.properties.has(property)
    )
      return "object";
    return "data";
  }

  // Outside Java compatibility a range names a datatype when it is declared one, sits in the XML Schema
  // namespace, or is `rdfs:Literal`. Anything else cannot be a data range, so it
  // implies an object property - whether or not the range IRI happens to carry a
  // local class declaration. `doap:blog` ranges over `rdfs:Resource` and
  // `sioct:Weblog`, neither declared in that document, and is an object property
  // all the same.
  #categoryForRange(range, index, property) {
    if (range.termType === "BlankNode") {
      const evidence = index.BlankNode.get(range.value);
      const data =
        this.#isDataRangeTerm(range) ||
        evidence?.isDatatype === true ||
        (property === RDF_VOCABULARY.type && evidence?.legacyFacet === true);
      // Java can defer reading a restriction (notably owl:hasSelf) until
      // its owning range axiom requests it. Recognize the typed property
      // slot now and leave expression validation and consumption to that owner.
      const object =
        this.#isKnownClassExpressionTerm(range) ||
        evidence?.isClass === true ||
        evidence?.restriction === true;
      if (data === object) return undefined;
      return data ? "data" : "object";
    }
    const rangeIri = range.value;
    const fixed = this.#javaNamedRangeRole(range, property);
    if (fixed) return fixed;
    if (
      rangeIri === RDFS_VOCABULARY.Literal ||
      rangeIri.startsWith(XSD_NAMESPACE) ||
      index.NamedNode.get(rangeIri)?.isDatatype
    ) {
      return "data";
    }
    return "object";
  }

  // Ranges are a set, not a sequence: several corpus properties declare both a
  // literal and a class range, and taking whichever arrived first would make the
  // answer depend on how the document was serialised. A literal range can only
  // belong to a data property. A blank range with no known role offers no
  // evidence. Only consider roles available for the property being resolved.
  #categoryFromRanges(iri, index, permitted) {
    let result;
    for (const range of index.NamedNode.get(iri)?.ranges ?? []) {
      this.#execution.checkEach();
      const category = this.#categoryForRange(range, index, iri);
      if (!category || (permitted && !permitted.has(category))) continue;
      if (category === "data") return category;
      result = category;
    }
    return result;
  }

  #propertyEvidenceIndex() {
    if (this.#propertyEvidence.index) return this.#propertyEvidence.index;
    const index = new PropertyEvidence();
    const steps = collectPropertyEvidence(
      index,
      this.#read,
      this.#execution,
      this.#configuration,
      this.#rdfReconstructionPolicy.recoversRdfPropertyRolesWithoutDeclarations,
    );
    while (!steps.next().done) this.#execution.check();
    this.#propertyEvidence.index = index;
    return index;
  }

  #outgoing(subject, predicate) {
    return this.#read.outgoing(subject, predicate);
  }
}

// Older Java RDF encodings put the facet literals directly on the
// datatype node. Leave other literal annotations to their owner.
function* javaDirectFacets(read, execution, term) {
  for (const facet of JAVA_RDF_FACETS) {
    for (const quad of read.outgoing(term, facet, true)) {
      execution.checkEach();
      if (quad.object.termType === "Literal") yield quad;
    }
  }
}

function javaRestrictionLists(read, execution, term) {
  return read
    .outgoing(term, OWL_VOCABULARY.withRestrictions)
    .filter(({ object }) => {
      execution.checkEach();
      return SUBJECT_TERM_TYPES.has(object.termType);
    });
}

// Inspect only referenced blank ranges. The evidence index caches this
// authored shape once, including a negative result for a shared range.
function typedRestrictionRange(read, execution, range) {
  const singular = read.outgoing(range, OWL_VOCABULARY.onProperty);
  const plural = read.outgoing(range, OWL_VOCABULARY.onProperties);
  if (
    singular.length + plural.length !== 1 ||
    !SUBJECT_TERM_TYPES.has((singular[0] ?? plural[0]).object.termType)
  )
    return false;
  return read.outgoing(range, RDF_VOCABULARY.type).some(({ object }) => {
    execution.checkEach();
    return (
      object.termType === "NamedNode" &&
      object.value === OWL_VOCABULARY.Restriction
    );
  });
}

// Use the same selected authored rows during discovery and direct
// reconstruction. No inferred role or pending mutation enters this index.
function* collectPropertyEvidence(
  index,
  read,
  execution,
  configuration,
  recoversRestrictionProperties,
  interval = 0,
) {
  const entryFor = (term) => index.entry(term);

  const evidencePredicates = [
    RDFS_VOCABULARY.subPropertyOf,
    OWL_VOCABULARY.equivalentProperty,
  ];
  const javaPositions =
    recoversRestrictionProperties && configuration.parsingMode === "compatible";
  // Final range dispatch sees each graph row once, in first-source
  // order. Only streaming inference replays qualifying repetitions.
  const rangeSelection = {
    predicates: [RDFS_VOCABULARY.range],
    typeValues: [],
    includeRepeats: false,
  };
  const ranges = javaPositions
    ? read.sourceQuads(rangeSelection)
    : read.indexedQuads({ ...rangeSelection, replay: true });
  let visited = 0;
  for (const { subject, object } of ranges) {
    if (++visited % CHECK_INTERVAL === 0) yield;
    execution.checkEach();
    if (
      subject.termType !== "NamedNode" ||
      !SUBJECT_TERM_TYPES.has(object.termType)
    )
      continue;
    entryFor(subject).ranges.push(object);
    if (recoversRestrictionProperties && object.termType === "BlankNode") {
      const preparation = read.ensurePrepared?.(object);
      if (preparation) yield preparation;
      entryFor(object).restriction ??= typedRestrictionRange(
        read,
        execution,
        object,
      );
    }
  }
  if (javaPositions)
    evidencePredicates.push(
      RDF_VOCABULARY.type,
      OWL_VOCABULARY.disjointWith,
      OWL_VOCABULARY.equivalentClass,
      OWL_VOCABULARY.datatypeComplementOf,
      OWL_VOCABULARY.onDatatype,
      OWL_VOCABULARY.complementOf,
    );
  if (recoversRestrictionProperties)
    evidencePredicates.push(
      OWL_VOCABULARY.onProperty,
      OWL_VOCABULARY.onClass,
      OWL_VOCABULARY.onDataRange,
      OWL_VOCABULARY.someValuesFrom,
      OWL_VOCABULARY.allValuesFrom,
      RDFS_VOCABULARY.subClassOf,
    );
  for (const quad of read.indexedQuads({
    predicates: evidencePredicates,
    typeValues: RANGE_AND_CHARACTERISTIC_TYPE_VALUES,
    replay: true,
    interval,
  })) {
    if (!quad) {
      yield;
      continue;
    }
    execution.checkEach();
    const { subject, object, predicate } = quad;
    switch (predicate.value) {
      case OWL_VOCABULARY.equivalentClass:
        if (
          subject.termType === "NamedNode" &&
          object.termType === "NamedNode"
        ) {
          (entryFor(subject).equivalent ??= []).push(object.value);
          (entryFor(object).equivalent ??= []).push(subject.value);
        }
        break;
      case OWL_VOCABULARY.complementOf:
        if (
          subject.termType === "BlankNode" &&
          SUBJECT_TERM_TYPES.has(object.termType)
        )
          entryFor(subject).isClass = true;
        break;
      case OWL_VOCABULARY.onDatatype:
        if (
          subject.termType === "BlankNode" &&
          object.termType === "NamedNode"
        ) {
          // Direct facets can be decoded on an established datatype
          // restriction. Their literals alone do not declare a datatype.
          const preparation = read.ensurePrepared?.(subject);
          if (preparation) yield preparation;
          const entry = entryFor(subject);
          entry.hasRestrictionList ??= read
            .outgoing(subject, OWL_VOCABULARY.withRestrictions)
            .some(({ object }) => {
              execution.checkEach();
              return SUBJECT_TERM_TYPES.has(object.termType);
            });
          if (entry.hasRestrictionList) entry.isDatatype = true;
          else
            entry.legacyFacet ??= !javaDirectFacets(
              read,
              execution,
              subject,
            ).next().done;
        }
        break;
      case OWL_VOCABULARY.datatypeComplementOf:
        if (!SUBJECT_TERM_TYPES.has(object.termType)) break;
        entryFor(subject).isDatatype = true;
        if (object.termType === "NamedNode") entryFor(object).isDatatype = true;
        break;
      case OWL_VOCABULARY.disjointWith:
      case OWL_VOCABULARY.onClass:
      case RDFS_VOCABULARY.subClassOf:
        if (
          predicate.value !== OWL_VOCABULARY.onClass &&
          subject.termType === "NamedNode"
        )
          entryFor(subject).isClass = true;
        if (object.termType === "NamedNode") entryFor(object).isClass = true;
        break;
      case OWL_VOCABULARY.onDataRange:
        if (object.termType === "NamedNode") entryFor(object).isDatatype = true;
        break;
      case OWL_VOCABULARY.someValuesFrom:
      case OWL_VOCABULARY.allValuesFrom:
        if (object.termType === "BlankNode") {
          const preparation = read.ensurePrepared?.(object);
          if (preparation) yield preparation;
          entryFor(object).restriction ??= typedRestrictionRange(
            read,
            execution,
            object,
          );
        }
        break;
      case OWL_VOCABULARY.onProperty:
        if (object.termType === "NamedNode")
          entryFor(object).usedAsRestrictionProperty = true;
        break;
      case RDFS_VOCABULARY.subPropertyOf:
      case OWL_VOCABULARY.equivalentProperty:
        if (SUBJECT_TERM_TYPES.has(object.termType)) {
          index.relate(subject, object);
        }
        break;
      case RDF_VOCABULARY.type:
        index.type(
          subject,
          object,
          javaPositions ? isAssertionType : undefined,
        );
        break;
      default:
        break;
    }
  }

  // `owl:inverseOf` only relates object properties, on either side.
  for (const quad of read.indexedQuads({
    predicates: [OWL_VOCABULARY.inverseOf],
    replay: true,
    interval,
  })) {
    if (!quad) {
      yield;
      continue;
    }
    execution.checkEach();
    const { subject, object } = quad;
    if (SUBJECT_TERM_TYPES.has(object.termType)) index.inverse(subject, object);
  }
}

// A qualified predicate can have both authored and aliased spellings.
// Expand only the requested index groups, keeping their traversal order.
// All terms have already been interned by the streaming reader.
function diagnosticView(read, aliases, canonical, execution, dataset) {
  const view = createJavaSubjectView(
    read,
    canonical,
    execution,
    undefined,
    (subject) =>
      isCompactRdfGraph(dataset)
        ? dataset.matchingStatementsJava(subject, undefined, execution)
        : dataset.match(subject, null, null, null),
  );
  function* select(method, selection) {
    const predicates = selection.predicates.flatMap((name) => [
      name,
      ...(aliases.get(name) ?? []),
    ]);
    for (const raw of read[method]({ ...selection, predicates })) {
      if (!raw) {
        yield;
        continue;
      }
      const { subject, predicate, object } = canonical(raw);
      yield {
        subject: subject.term,
        predicate: predicate.term,
        object: object.term,
      };
    }
  }
  return {
    ...view,
    sourceQuads: (selection) => select("sourceQuads", selection),
    indexedQuads: (selection) => select("indexedQuads", selection),
  };
}

async function javaPropertyEvidence(
  { read, execution, configuration, propertyEvidence, dataset },
  aliases,
  canonical,
) {
  // A prepared raw index is valid only when both readers see the same keys.
  if (!aliases && propertyEvidence.index) return propertyEvidence.index;
  propertyEvidence.index = undefined;
  const view = aliases
    ? diagnosticView(read, aliases, canonical, execution, dataset)
    : undefined;
  const index = new PropertyEvidence();
  try {
    const steps = collectPropertyEvidence(
      index,
      view ?? read,
      execution,
      configuration,
      true,
      CHECK_INTERVAL,
    );
    for (let step = steps.next(); !step.done; step = steps.next()) {
      const turn = step.value ?? execution.cooperateBatch();
      if (turn) await turn;
    }
    propertyEvidence.index = index;
    return index;
  } finally {
    view?.release();
  }
}

const requireBlankNodeLimit = (blankNodeCount, configuration) => {
  if (blankNodeCount > configuration.maxBlankNodes) {
    throw new ResourceLimitError("The RDF blank-node limit was exceeded", {
      limit: configuration.maxBlankNodes,
      observed: blankNodeCount,
      resource: "maxBlankNodes",
    });
  }
};

const validateDataset = async (dataset, configuration, execution) => {
  if (
    !dataset ||
    typeof dataset[Symbol.iterator] !== "function" ||
    typeof dataset.match !== "function" ||
    (!isCompactRdfGraph(dataset) &&
      (typeof dataset.add !== "function" ||
        typeof dataset.delete !== "function" ||
        typeof dataset.has !== "function")) ||
    !Number.isSafeInteger(dataset.size) ||
    dataset.size < 0
  ) {
    throw new TypeError("dataset must implement RDF/JS DatasetCore");
  }
  if (dataset.size > configuration.maxQuads) {
    throw new ResourceLimitError("The RDF quad limit was exceeded", {
      limit: configuration.maxQuads,
      observed: dataset.size,
      resource: "maxQuads",
    });
  }

  const blankNodes = new Set();
  const sourceLocatedStatements = [];
  let observed = 0;
  if (isCompactRdfGraph(dataset)) {
    // Compact rows hold dense term IDs. A term that passed checks in one position passes them
    // again, so a row is checked only while it holds an unchecked term, in the
    // quad check's order, which keeps the first failure. Per-position flags and
    // a blank-node flag per term cost a few bytes per term.
    const terms = dataset.termCount;
    const checkedSubjects = new Uint8Array(terms);
    const checkedPredicates = new Uint8Array(terms);
    const checkedObjects = new Uint8Array(terms);
    const checkedGraphs = new Uint8Array(terms);
    // 0: not yet seen, 1: counted blank node, 2: another term type.
    const blankKinds = new Uint8Array(terms);
    let blankNodeCount = 0;
    const countBlankNode = (id) => {
      if (blankKinds[id] === 0) {
        const blank = dataset.termById(id).termType === "BlankNode";
        blankKinds[id] = blank ? 1 : 2;
        if (blank) blankNodeCount += 1;
      }
    };
    const size = dataset.size;
    while (observed < size) {
      const row = dataset.providerRowAt(observed);
      const subject = dataset.rowTermId(row, 0);
      const predicate = dataset.rowTermId(row, 1);
      const object = dataset.rowTermId(row, 2);
      const graph = dataset.rowTermId(row, 3);
      if (configuration.sourceLocations && dataset.hasSourceLocations) {
        const sourceLocation = dataset.sourceLocationAt(row);
        if (sourceLocation)
          sourceLocatedStatements.push({
            graphKey: termKey(dataset.termById(graph)),
            sourceLocation,
            tripleKey: tripleKey(
              dataset.termById(subject),
              dataset.termById(predicate),
              dataset.termById(object),
            ),
          });
      }
      if (
        checkedSubjects[subject] === 0 ||
        checkedPredicates[predicate] === 0 ||
        checkedObjects[object] === 0 ||
        checkedGraphs[graph] === 0
      ) {
        requireQuadTerms(
          dataset.termById(subject),
          dataset.termById(predicate),
          dataset.termById(object),
          dataset.termById(graph),
        );
        checkedSubjects[subject] = 1;
        checkedPredicates[predicate] = 1;
        checkedObjects[object] = 1;
        checkedGraphs[graph] = 1;
      }
      observed += 1;
      countBlankNode(subject);
      countBlankNode(object);
      countBlankNode(graph);
      requireBlankNodeLimit(blankNodeCount, configuration);
      if (observed % CHECK_INTERVAL === 0) {
        const yielded = execution.cooperateBatch();
        if (yielded) await yielded;
      }
    }
  }
  for (const currentQuad of isCompactRdfGraph(dataset) ? [] : dataset) {
    requireQuad(currentQuad);
    const sourceLocation = snapshotQuadSourceLocation(
      currentQuad,
      configuration,
    );
    if (sourceLocation) {
      sourceLocatedStatements.push(
        Object.freeze({
          graphKey: termKey(currentQuad.graph),
          sourceLocation,
          tripleKey: tripleKey(
            currentQuad.subject,
            currentQuad.predicate,
            currentQuad.object,
          ),
        }),
      );
    }
    observed += 1;
    for (const term of [
      currentQuad.subject,
      currentQuad.object,
      currentQuad.graph,
    ]) {
      if (term.termType === "BlankNode") {
        blankNodes.add(termKey(term));
      }
    }
    requireBlankNodeLimit(blankNodes.size, configuration);
    if (observed % CHECK_INTERVAL === 0) {
      const yielded = execution.cooperateBatch();
      if (yielded) await yielded;
    }
  }
  if (observed !== dataset.size) {
    throw new TypeError("dataset.size must equal its iterable quad count");
  }
  execution.check();
  return Object.freeze(sourceLocatedStatements);
};

const newDocumentScope = () =>
  `urn:owlapi-js:rdf-document:${createRdfDocumentIdentifier()}`;

export class RdfToOwlTranslator {
  #dataFactory;
  #usesDefault;

  constructor({ dataFactory } = {}) {
    this.#usesDefault = dataFactory === undefined;
    if (this.#usesDefault) dataFactory = new OWLDataFactory();
    if (typeof dataFactory?.getOWLOntologyID !== "function") {
      throw new TypeError(
        "dataFactory must implement the OWLDataFactory contract",
      );
    }
    this.#dataFactory = dataFactory;
  }

  async #prepareReconstructionInput(
    dataset,
    { baseIRI, configuration, documentIRI } = {},
    selected,
  ) {
    const normalizedConfiguration = normalizeConfiguration(configuration);
    // Resolve against the embedded base first (RFC 3986 section 5.1).
    // For header selection the retrieval IRI remains a candidate when
    // the base only names a vocabulary namespace.
    const effectiveIRI = baseIRI ?? documentIRI;
    const normalizedDocumentIRI =
      effectiveIRI === undefined ? undefined : IRI.create(effectiveIRI);
    const execution = new ExecutionController(normalizedConfiguration);
    const sourceLocatedStatements = await validateDataset(
      dataset,
      normalizedConfiguration,
      execution,
    );
    const useJavaEvents =
      javaTraversalEnabled(normalizedConfiguration) &&
      usesJavaRdfHandlerOrder(
        OWLOntologyLoaderConfiguration.prototype.getBehaviorProfileId.call(
          normalizedConfiguration,
        ),
        normalizedConfiguration.parsingMode,
      );
    const graphSelection = useJavaEvents
      ? await selectJavaOntologyGraph(
          dataset,
          normalizedConfiguration,
          execution,
        )
      : selectOntologyGraph(dataset, normalizedConfiguration);
    if (useJavaEvents) selected?.(graphSelection.dataset);
    execution.check();
    const diagnostics = [...graphSelection.diagnostics];
    const sourceLocationsByTriple = await reconstructionInputSourceLocations(
      dataset,
      sourceLocatedStatements,
      graphSelection,
      execution,
    );

    const factory =
      useJavaEvents && this.#usesDefault
        ? new OWLDataFactory({
            behaviorProfileId:
              OWLOntologyLoaderConfiguration.prototype.getBehaviorProfileId.call(
                normalizedConfiguration,
              ),
          })
        : this.#dataFactory;
    const owned =
      isCompactRdfGraph(graphSelection.dataset) &&
      readDataFactoryBehaviorDefinition(factory) !== undefined &&
      Object.getPrototypeOf(factory) === OWLDataFactory.prototype;
    return {
      configuration: normalizedConfiguration,
      owned,
      useJavaEvents,
      sourceSyntax: useJavaEvents ? readSourceSyntax(dataset) : undefined,
      sourceStatementCount: readSourceStatementCount(dataset),
      dataFactory:
        normalizedConfiguration.parsingMode === "preserve"
          ? createSourcePreservingDataFactory(factory)
          : factory,
      dataset: graphSelection.dataset,
      iriFactory: owned ? parseIriFactory(graphSelection.dataset) : IRI,
      read: createRdfReadView(
        graphSelection.dataset,
        execution,
        true,
        INDEXED_TYPE_VALUES,
      ),
      // Only authored graph evidence is shared. Each interpreter keeps its
      // own inferred roles, diagnostics and consumption marks.
      propertyEvidence: { index: undefined },
      diagnostics,
      documentIRI: normalizedDocumentIRI,
      retrievalIRI:
        documentIRI === undefined || documentIRI === effectiveIRI
          ? undefined
          : IRI.create(documentIRI),
      documentScope: newDocumentScope(),
      // Source base IRIs and blank labels can repeat in different documents.
      // This private scope remains stable across every pass of one preparation.
      roleProofScope: (nextRoleProofScope++).toString(),
      execution,
      merged: graphSelection.merged,
      selectedGraph: graphSelection.selectedGraph,
      sourceComplete:
        graphSelection.merged || graphSelection.dataset.size === dataset.size,
      sourceLocationsByTriple,
    };
  }

  /** Prepare a document once; the manager supplies AllDecl after resolving imports. */
  async prepare(dataset, options = {}, transfer = false) {
    let input, projection;
    try {
      input = await this.#prepareReconstructionInput(
        dataset,
        options,
        (value) => {
          projection = value;
        },
      );
    } catch (error) {
      if (projection !== dataset && isCompactRdfGraph(projection))
        projection.release();
      if (transfer && isCompactRdfGraph(dataset)) dataset.release();
      throw error;
    }
    // The manager has folded a source format into the configuration.
    // Direct translation never runs the automatic Java parser selection.
    input.rioTurtle =
      input.sourceSyntax === "text/turtle" &&
      input.configuration.format === undefined;
    if (
      transfer &&
      (input.owned || input.useJavaEvents) &&
      dataset !== input.dataset &&
      isCompactRdfGraph(dataset)
    )
      dataset.release();
    if (input.useJavaEvents) return this.#prepareJava(input, transfer);
    // The input owns a projected graph and the source evidence still needed.
    // eslint-disable-next-line no-useless-assignment -- Release the original graph before discovering declarations in the copy.
    dataset = undefined;
    const transaction = new OntologyTransaction(
      input.useJavaEvents ? input.dataFactory : this.#dataFactory,
      input.configuration,
      input.owned,
    );
    const interpreter = new RdfGraphInterpreter({
      ...input,
      diagnostics: [],
      transaction,
    });
    await interpreter.discoverDeclarationsAndImports();
    const { ontology } = transaction.commit({ diagnostics: [] }, transfer);
    const ontologyID = ontology.getOntologyID();
    const declarations = [];
    for (const axiom of ontology.getAxioms())
      if (axiom.kind === OWLObjectKind.DECLARATION_AXIOM)
        declarations.push(axiom.entity);
    // Network/file retrieval and parsing other documents are not work on this
    // RDF document. Preserve its spent budget across the import-discovery gap.
    input.execution.pause();
    return {
      declarations: Object.freeze(declarations),
      deferOntologyIdentity: interpreter.defersJavaRdfOntologyId(),
      sourceComplete: input.sourceComplete,
      sourceRoles: interpreter.sourceStructure().roles,
      ontology,
      discoverSourceRoles: async (
        declarationEntities,
        sourceRoles,
        stage,
        reconsiderImports,
      ) => {
        input.execution.resume();
        const discovery = new RdfGraphInterpreter({
          ...input,
          declarationEntities,
          sourceRoles,
          reconsiderImports,
          diagnostics: [],
          transaction: new OntologyTransaction(
            input.useJavaEvents ? input.dataFactory : this.#dataFactory,
            input.configuration,
            input.owned,
          ),
        });
        try {
          await discovery.discoverSourceRoles(stage);
          return {
            roles: discovery.discoveredNamedRoles(),
            defaultRoles: discovery.discoveredDefaultRoles(),
          };
        } finally {
          input.execution.pause();
        }
      },
      reconstruct: (
        declarationEntities,
        sourceRoles,
        transferResult = false,
        javaImportedSignature,
      ) => {
        const reconstruction = input;
        // Built-in manager CP 3 is single-use. The interpreter owns the graph
        // until it returns the buffer; publication then retains no parser input.
        if (transferResult) input = undefined;
        reconstruction.execution.resume();
        const translated = this.#reconstruct(
          reconstruction,
          declarationEntities,
          ontologyID,
          sourceRoles,
          transferResult,
          javaImportedSignature,
        );
        if (!transferResult || !reconstruction.owned) return translated;
        return translated.finally(() => {
          reconstruction.iriFactory.release();
          reconstruction.dataset.release();
          reconstruction.propertyEvidence.index = undefined;
          reconstruction.read =
            reconstruction.dataset =
            reconstruction.iriFactory =
              undefined;
        });
      },
    };
  }

  async #prepareJava(input, transfer) {
    let active = input;
    const dispose = () => {
      if (!active) return;
      const current = active;
      active = undefined;
      if (current.owned) current.iriFactory.release();
      if (isCompactRdfGraph(current.dataset)) current.dataset.release();
      current.propertyEvidence.index = undefined;
      current.read = current.dataset = current.iriFactory = undefined;
    };
    try {
      const transaction = new OntologyTransaction(
        input.dataFactory,
        input.configuration,
        input.owned,
      );
      const discovery = await discoverJavaDocument(input, transaction);
      const { ontology } = transaction.commit({ diagnostics: [] }, transfer);
      const ontologyID = ontology.getOntologyID();
      input.execution.pause();
      return {
        ...discovery,
        javaPrepared: true,
        sourceComplete: input.sourceComplete,
        ontology,
        dispose,
        reconstruct: async (
          declarations,
          sourceRoles,
          transferResult = false,
          signature,
          javaHistory,
        ) => {
          if (!active)
            throw new Error("RDF document preparation has been released");
          try {
            active.execution.resume();
            return await this.#reconstruct(
              {
                ...active,
                javaHistory,
                parserCount: discovery.parserCount,
                caller: "manager",
              },
              [],
              ontologyID,
              sourceRoles,
              transferResult,
              signature,
            );
          } finally {
            if (transferResult) dispose();
          }
        },
      };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  async translate(dataset, options = {}) {
    let projection;
    try {
      const input = await this.#prepareReconstructionInput(
        dataset,
        options,
        (value) => {
          projection = value;
        },
      );
      input.caller = "direct";
      dataset = undefined;
      return await this.#reconstruct(
        input,
        options.declarationEntities,
        undefined,
        options.sourceRoles,
      );
    } finally {
      if (isCompactRdfGraph(projection)) projection.release();
    }
  }

  async #reconstruct(
    input,
    declarationEntities = [],
    ontologyID,
    sourceRoles = [],
    transfer = false,
    javaImportedSignature,
  ) {
    const factory = input.useJavaEvents
      ? guardedFactory(input.dataFactory, input)
      : this.#dataFactory;
    const transaction = new OntologyTransaction(
      factory,
      input.configuration,
      input.owned,
      input.useJavaEvents,
      input.dataFactory,
      input.execution,
    );
    if (ontologyID) transaction.setOntologyID(ontologyID);
    const diagnostics = [...input.diagnostics];
    const Interpreter = input.useJavaEvents
      ? JavaRdfTraversal
      : RdfGraphInterpreter;
    const interpreter = new Interpreter({
      ...input,
      ...(input.useJavaEvents && {
        guardedFactory: factory,
        readPropertyEvidence: (aliases, canonical) =>
          javaPropertyEvidence(input, aliases, canonical),
        prepareJavaTypedReader: (scope, guardedFactory) => {
          scope.heads = new Map();
          const read = createJavaSubjectView(
            input.read,
            scope.canonical,
            input.execution,
            scope.authoredOperand,
            isCompactRdfGraph(input.dataset)
              ? (subject) =>
                  input.dataset.matchingStatementsJava(
                    subject,
                    undefined,
                    input.execution,
                  )
              : (subject) => input.dataset.match(subject, null, null, null),
          );
          const evaluator = (remapped) =>
            new RdfGraphInterpreter({
              ...input,
              guardedFactory,
              diagnostics,
              read,
              claimScopedRow: (row) => {
                if (!remapped || row.predicate.value === RDF_VOCABULARY.type)
                  return scope.consume(read.origin(row));
              },
              transaction: { addAxiom: scope.emit },
            });
          const consuming = evaluator(false);
          const operations = consuming.prepareJavaTypedReads(scope);
          return {
            ...operations,
            readRules: async (rules, variables) => {
              Object.assign(scope, { variables });
              let ordinary, remapped;
              for (const type of rules) {
                if (scope.hasDetachedSides(type.subject)) {
                  remapped ??= await evaluator(true).scopedRuleVisitor(
                    scope,
                    true,
                  );
                  await remapped(type, true);
                }
                const visit = scope.isRemapped(type.subject)
                  ? (remapped ??= await evaluator(true).scopedRuleVisitor(
                      scope,
                      true,
                    ))
                  : (ordinary ??= await consuming.scopedRuleVisitor(
                      scope,
                      false,
                    ));
                await visit(type);
              }
            },
            release: () => read.release(),
          };
        },
        limits: {
          requireListArity,
          requireDistinctListArity: (
            values,
            minimum,
            predicate,
            logicalIdentity,
          ) =>
            requireDistinctListArity(
              values,
              minimum,
              predicate,
              input.execution,
              logicalIdentity,
            ),
          checkRdfListLength,
          checkExpressionDepth,
          checkAnnotationDepth,
        },
        literalValue: (term) => literalValue(factory, input.iriFactory, term),
        unconsumedDetails: (quad, source) =>
          statementDetails(
            input.selectedGraph,
            input.sourceLocationsByTriple,
            quad,
            source,
          ),
      }),
      declarationEntities,
      sourceRoles,
      javaImportedSignature,
      diagnostics,
      ontologyID,
      transaction,
    });
    await interpreter.interpret();
    const loaderMetaData = await interpreter.parserMetaData();
    const javaRdfOntologyIdCandidates =
      interpreter.javaRdfOntologyIdCandidates();
    input.execution.check();

    return transaction.commit(
      {
        diagnostics,
        loaderMetaData,
        ...(javaRdfOntologyIdCandidates
          ? {
              javaRdfOntologyIdCandidates,
              ...(input.useJavaEvents &&
                javaRdfOntologyIdCandidates.length > 1 && {
                  javaRdfOriginalID: ontologyID,
                }),
            }
          : {}),
        ...(input.configuration.parsingMode === "preserve"
          ? { sourceStructure: interpreter.sourceStructure() }
          : {}),
        documentIRI: input.documentIRI,
        merged: input.merged,
        selectedGraph: input.selectedGraph,
      },
      transfer,
      input.useJavaEvents && input.caller === "manager" && transfer
        ? input.execution
        : undefined,
    );
  }
}
