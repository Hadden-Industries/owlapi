import {
  OWLOntologyStorageError,
  OWLParserError,
  ResourceLimitError,
} from "../../io/errors.js";
import { OWLOntologyLoaderConfiguration } from "../../model/owlOntologyLoaderConfiguration.js";
import {
  createSourcePreservingDataFactory,
  OWLDataFactory,
} from "../../model/owlDataFactory.js";
import {
  OWL_OBJECT_KINDS,
  OWL_OBJECT_KINDS_WITH_SWRL,
  OWLObjectKind,
} from "../../model/kinds.js";
import {
  OwlToRdfTranslator,
  readMappedRuleLiterals,
} from "../mapping/owlToRdfTranslator.js";
import { IRI } from "../../model/structural.js";
import { transformObject } from "../model/objectTransform.js";
import { structuralFields } from "../model/structuralFields.js";
import { swrlClassAtom, swrlRule } from "../model/swrl.js";
import { RdfToOwlTranslator } from "../mapping/rdfToOwlTranslator.js";
import { javaTraversalEnabled } from "../behavior/javaRdfTraversal.js";
import { usesJavaRdfHandlerOrder } from "../behavior/ontologyBehaviorContext.js";
import { hasNormalizedSingleton } from "../model/setConstructs.js";
import {
  compareRdfProjectionCollections,
  compareStoredOntology,
} from "../model/ontologyStructuralIsomorphism.js";
import { checkStructuralGraphLimits } from "../model/structuralValidation.js";
import { isCompactRdfGraph } from "../rdfjs/compactRdfGraph.js";
import { rdfDataFactory } from "../rdfjs/environment.js";
import { DataFactory as RdfDataFactory } from "../rdfjs/dataModel.js";
import { languageTagKind } from "../parsing/languageTag.js";
import {
  BUILT_IN_DATA_PROPERTIES,
  BUILT_IN_OBJECT_PROPERTIES,
  OWL1_OBJECT_PROPERTY_TYPES,
  OWL_VOCABULARY,
  RDF_VOCABULARY,
  RDFS_VOCABULARY,
} from "../rdfjs/vocabulary.js";
import { snapshotAxioms, sortedStructuralValues } from "./snapshotValues.js";

const configurations = new WeakMap();
const normativeKinds = new Set(OWL_OBJECT_KINDS);
const swrlKinds = new Set(OWL_OBJECT_KINDS_WITH_SWRL);
const builtInLogicalProperties = new Set([
  ...BUILT_IN_DATA_PROPERTIES,
  ...BUILT_IN_OBJECT_PROPERTIES,
]);
const rdfLogicalPropertyTypes = new Set([
  OWL_VOCABULARY.DatatypeProperty,
  OWL_VOCABULARY.ObjectProperty,
  ...OWL1_OBJECT_PROPERTY_TYPES,
]);

/** Bound recursive mapping before sorting the snapshot or allocating its RDF graph. */
const checkRdfStorageLimits = (snapshot, configuration, policy) => {
  const axioms = snapshotAxioms(snapshot);
  if (axioms.length > configuration.maxAxioms)
    throw new ResourceLimitError("RDF storage axiom limit exceeded", {
      resource: "maxAxioms",
      limit: configuration.maxAxioms,
    });
  const kinds = policy.supportsScopedSwrl ? swrlKinds : normativeKinds;
  for (const values of [
    [snapshot.ontologyID],
    snapshot.authoredImportDeclarations,
    snapshot.directOntologyAnnotations,
    axioms,
  ])
    for (const value of values)
      checkStructuralGraphLimits(
        value,
        kinds,
        policy.maxStructureDepth,
        policy.maxAnnotationDepth,
      );
};

/** Stable traversal of the captured revision without cloning its model or publication sets. */
export const createRdfStorageOntology = (snapshot) => {
  const direct = {
    ontologyID: snapshot.ontologyID,
    annotations: sortedStructuralValues(snapshot.directOntologyAnnotations),
    axioms: sortedStructuralValues(snapshotAxioms(snapshot)),
    imports: sortedStructuralValues(snapshot.authoredImportDeclarations),
  };
  return {
    direct,
    getOntologyID: () => direct.ontologyID,
    getAnnotations: () => direct.annotations,
    getAxioms: () => direct.axioms,
    getImportsDeclarations: () => direct.imports,
    *getAxiomsByType(kind) {
      for (const axiom of direct.axioms) {
        if (axiom.kind === kind) yield axiom;
      }
    },
  };
};

/** Java folds RDF tags. Turtle must still reject inadmissible source spellings
 * even if Unicode case folding could turn them into ASCII language tags. */
class JavaStorageDataFactory extends RdfDataFactory {
  constructor(acceptsMalformedTags) {
    super();
    this.acceptsMalformedTags = acceptsMalformedTags;
  }

  literal(value, languageOrDatatype) {
    const language =
      typeof languageOrDatatype === "string" &&
      (this.acceptsMalformedTags ||
        languageTagKind(languageOrDatatype) !== undefined)
        ? languageOrDatatype.toLowerCase()
        : languageOrDatatype;
    return super.literal(value, language);
  }
}

/** Each save owns its blank-node allocator independently of earlier parsing. */
export const mapStorageOntologyToRdf = (
  ontology,
  { behaviorProfileId, acceptsMalformedTags = false, ...options } = {},
) =>
  new OwlToRdfTranslator({
    dataFactory:
      behaviorProfileId === "java-owlapi-5.5.1"
        ? new JavaStorageDataFactory(acceptsMalformedTags)
        : new RdfDataFactory(),
  }).translateForStorage(ontology, options);

const hasPotentialLogicalRuleAnnotation = (
  dataset,
  predicates,
  logicalProperties,
) => {
  const type = rdfDataFactory.namedNode(RDF_VOCABULARY.type);
  const subPropertyOf = rdfDataFactory.namedNode(RDFS_VOCABULARY.subPropertyOf);
  const compact = isCompactRdfGraph(dataset);
  const hasSubPropertyTerm =
    !compact || dataset.namedNodeId(subPropertyOf.value) !== undefined;
  // The Java RDF reader allows a declared role to propagate over a named
  // subproperty component. Visiting each reachable IRI once proves that
  // components without a logical property role need no reconstruction.
  for (const iri of predicates) {
    if (logicalProperties.has(iri)) return true;
    const node = rdfDataFactory.namedNode(iri);
    for (const { object } of dataset.match(node, type)) {
      if (
        object.termType === "NamedNode" &&
        rdfLogicalPropertyTypes.has(object.value)
      )
        return true;
    }
    if (!hasSubPropertyTerm) continue;
    for (const { object } of dataset.match(node, subPropertyOf))
      if (object.termType === "NamedNode") predicates.add(object.value);
    // A predicate-and-object match uses the predicate index. An object-only
    // match instead examines each reachable IRI's incoming rows once.
    const incoming = compact
      ? dataset.match(undefined, undefined, node)
      : dataset.match(undefined, subPropertyOf, node);
    for (const { subject, predicate } of incoming)
      if (
        subject.termType === "NamedNode" &&
        (!compact || predicate.value === subPropertyOf.value)
      )
        predicates.add(subject.value);
  }
  return false;
};

/** Project actual writer terms through the same language/typed overloads as
 * the RDF reader. Both direct annotations and class expressions can carry
 * those literals. Keep each side a set independently of its iteration order. */
function mappedRuleReplacements(terms, factory) {
  const replacements = new Map();
  for (const [literal, term] of terms ?? []) {
    const mapped = factory.getOWLLiteral(
      term.value,
      term.language || IRI.create(term.datatype.value),
    );
    if (!literal.equals(mapped)) replacements.set(literal, mapped);
  }
  return replacements;
}

function mergedRuleMembers() {
  throw new OWLOntologyStorageError(
    "RDF literal mapping merges scoped SWRL rules, atoms, predicate operands or annotations",
    { reason: "ONTOLOGY_NOT_REPRESENTABLE" },
  );
}

function projectedRules(rules, replacements, factory) {
  const expected = new Map();
  const transformed = new Map();
  const replace = (value) => replacements.get(value);
  const project = (value) =>
    transformed.get(value) ??
    transformObject(value, factory, replace, transformed);
  const atom = (value) => {
    if (value.kind !== OWLObjectKind.SWRL_CLASS_ATOM) return value;
    const predicate = project(value.predicate);
    return predicate === value.predicate
      ? value
      : swrlClassAtom(predicate, value.argument);
  };
  for (const rule of rules) {
    const candidate = replacements.size
      ? swrlRule(
          rule.body.map(atom),
          rule.head.map(atom),
          rule.annotations.map(project),
        )
      : rule;
    const key = candidate.structuralKey();
    if (
      candidate.body.length !== rule.body.length ||
      candidate.head.length !== rule.head.length ||
      candidate.annotations.length !== rule.annotations.length ||
      expected.has(key)
    )
      mergedRuleMembers();
    expected.set(key, candidate);
  }
  // Rebuilding a set often preserves the containing atom while merging two
  // of its operands. Check each rebuilt node once, including shared predicates.
  for (const [original, projected] of transformed) {
    if (original === projected || Array.isArray(original)) continue;
    for (const field of structuralFields.get(original.kind))
      if (
        Array.isArray(original[field]) &&
        original[field].length !== projected[field].length
      )
        mergedRuleMembers();
  }
  return expected;
}

function needsLegacyRuleCheck(rules, dataset, importContext) {
  const predicates = new Set();
  for (const rule of rules) {
    for (const annotation of rule.annotations) {
      predicates.add(annotation.property.iri.value);
    }
  }
  if (!predicates.size) return false;
  const logicalProperties = importContext
    ? new Set(builtInLogicalProperties)
    : builtInLogicalProperties;
  if (importContext) {
    for (const { kind, iri } of importContext.declarationEntities)
      if (
        kind === OWLObjectKind.DATA_PROPERTY ||
        kind === OWLObjectKind.OBJECT_PROPERTY
      )
        logicalProperties.add(iri.value);
    for (const { type, iri } of importContext.sourceRoles)
      if (iri !== undefined && rdfLogicalPropertyTypes.has(type))
        logicalProperties.add(iri);
  }
  return hasPotentialLogicalRuleAnnotation(
    dataset,
    predicates,
    logicalProperties,
  );
}

export const usesPrivateJavaRdfStorage = (behaviorProfileId) =>
  javaTraversalEnabled() &&
  usesJavaRdfHandlerOrder(behaviorProfileId, "compatible");

export const isSingletonRdfRelation = (axiom) => {
  switch (axiom.kind) {
    case OWLObjectKind.EQUIVALENT_CLASSES_AXIOM:
      return axiom.classExpressions.length === 1;
    case OWLObjectKind.EQUIVALENT_OBJECT_PROPERTIES_AXIOM:
    case OWLObjectKind.EQUIVALENT_DATA_PROPERTIES_AXIOM:
      return axiom.properties.length === 1;
    case OWLObjectKind.SAME_INDIVIDUAL_AXIOM:
    case OWLObjectKind.DIFFERENT_INDIVIDUALS_AXIOM:
      return axiom.individuals.length === 1;
    default:
      return false;
  }
};

/** Prove round-trip representation of the affected families together before
 * a Turtle or RDF/XML sink can observe the mapped document. */
export async function verifyRdfStorageProjection(
  original,
  dataset,
  behaviorProfileId,
  importContext,
) {
  const traversal = usesPrivateJavaRdfStorage(behaviorProfileId);
  const rules = [],
    singletons = [];
  for (const axiom of original.getAxioms()) {
    if (axiom.kind === OWLObjectKind.SWRL_RULE) rules.push(axiom);
    else if (traversal && isSingletonRdfRelation(axiom)) singletons.push(axiom);
  }
  if (!rules.length && !singletons.length) return;
  const reconstruct =
    traversal || needsLegacyRuleCheck(rules, dataset, importContext);
  const terms = readMappedRuleLiterals(dataset);
  if (!reconstruct && !terms) return;
  const dataFactory = new OWLDataFactory({ behaviorProfileId });
  const replacements = mappedRuleReplacements(terms, dataFactory);
  if (!reconstruct && !replacements.size) return;
  // A folded union or intersection can temporarily contain one operand.
  // Let the projection compare cardinalities before reporting the merge.
  const expected = projectedRules(
    rules,
    replacements,
    replacements.size
      ? createSourcePreservingDataFactory(dataFactory)
      : dataFactory,
  );
  if (!reconstruct) return;

  const configuration = new OWLOntologyLoaderConfiguration({
    behaviorProfileId,
    parsingMode: "compatible",
    loadAnnotationAxioms: true,
    rdfDatasetGraphPolicy: "requireSingleGraph",
    collectWarnings: false,
    remoteImports: false,
    remoteJsonLdContexts: false,
  });
  let ontology;
  try {
    ({ ontology } = await new RdfToOwlTranslator({
      dataFactory,
    }).translate(dataset, { configuration, ...importContext }));
  } catch (cause) {
    if (!(cause instanceof OWLParserError)) throw cause;
    throw new OWLOntologyStorageError(
      singletons.length
        ? "The RDF graph cannot reconstruct the singleton relations"
        : "The RDF graph cannot reconstruct the scoped SWRL rules",
      { reason: "ONTOLOGY_NOT_REPRESENTABLE", cause },
    );
  }
  const reconstructed = ontology.getAxiomsByType(OWLObjectKind.SWRL_RULE);
  if (singletons.length) {
    const expectedValues = [...expected.values(), ...singletons];
    const actualValues = [...reconstructed];
    for (const axiom of ontology.getAxioms())
      if (isSingletonRdfRelation(axiom)) actualValues.push(axiom);
    if (!compareRdfProjectionCollections(expectedValues, actualValues))
      throw new OWLOntologyStorageError(
        "RDF reconstruction changes the projected singleton relations or scoped rules",
        { reason: "ONTOLOGY_NOT_REPRESENTABLE" },
      );
    return;
  }
  let matches = reconstructed.size === expected.size;
  if (matches && traversal) {
    matches = compareRdfProjectionCollections(
      [...expected.values()],
      [...reconstructed],
    );
  } else if (matches) {
    for (const rule of reconstructed) {
      if (!expected.has(rule.structuralKey())) {
        matches = false;
        break;
      }
    }
  }
  if (!matches)
    throw new OWLOntologyStorageError(
      traversal
        ? "RDF reconstruction changes the projected SWRL rules"
        : "An RDF logical property role changes a SWRL rule annotation",
      { reason: "ONTOLOGY_NOT_REPRESENTABLE" },
    );
}

export const prepareRdfStorageConfiguration = (
  snapshot,
  behaviorProfileId,
  policy,
) => {
  let byProfile = configurations.get(snapshot);
  const existing = byProfile?.get(behaviorProfileId);
  let configuration =
    existing ??
    new OWLOntologyLoaderConfiguration({
      behaviorProfileId,
      parsingMode: "strict",
      loadAnnotationAxioms: true,
      rdfDatasetGraphPolicy: "requireSingleGraph",
      collectWarnings: true,
      remoteImports: false,
      remoteJsonLdContexts: false,
    });
  checkRdfStorageLimits(snapshot, configuration, policy);
  if (!policy.requiresLosslessRdfRoundTrip || existing) return configuration;
  for (const axiom of snapshotAxioms(snapshot)) {
    if (hasNormalizedSingleton(axiom)) {
      configuration = configuration.withParsingMode("preserve");
      break;
    }
  }
  if (!byProfile) configurations.set(snapshot, (byProfile = new Map()));
  byProfile.set(behaviorProfileId, configuration);
  return configuration;
};

/** Reject a lossy RDF reverse mapping before the registry can publish text. */
export const verifyRdfStorage = async (
  original,
  dataset,
  configuration,
  syntaxName,
) => {
  const { ontology, context } = await new RdfToOwlTranslator().translate(
    dataset,
    { configuration },
  );
  if (
    context.diagnostics.length ||
    context.merged ||
    context.selectedGraph?.termType !== "DefaultGraph"
  )
    throw new OWLOntologyStorageError(
      `${syntaxName} reconstruction must be a diagnostic-free default graph`,
      { reason: "ONTOLOGY_NOT_REPRESENTABLE" },
    );
  const comparison = compareStoredOntology(original.direct, ontology);
  if (!comparison.equal)
    throw new OWLOntologyStorageError(
      `${syntaxName} does not preserve the ontology's direct OWL structure`,
      { reason: "ONTOLOGY_NOT_REPRESENTABLE", mismatch: comparison.mismatch },
    );
};
