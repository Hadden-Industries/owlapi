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
  isSingletonRdfRelation,
} from "../mapping/owlToRdfTranslator.js";
import { IRI, StructuralSet } from "../../model/structural.js";
import { transformObject } from "../model/objectTransform.js";
import { structuralFields } from "../model/structuralFields.js";
import { swrlClassAtom, swrlRule } from "../model/swrl.js";
import { RdfToOwlTranslator } from "../mapping/rdfToOwlTranslator.js";
import { javaSynonym } from "../mapping/javaRdfVocabulary.js";
import { CooperativeTurn } from "../eventLoopTurn.js";
import { javaTraversalEnabled } from "../behavior/javaRdfTraversal.js";
import { usesJavaRdfHandlerOrder } from "../behavior/ontologyBehaviorContext.js";
import { hasNormalizedSingleton } from "../model/setConstructs.js";
import {
  compareRdfProjectionCollections,
  compareStoredOntology,
} from "../model/ontologyStructuralIsomorphism.js";
import { checkStructuralGraphLimits } from "../model/structuralValidation.js";
import { StreamDocumentSource } from "../../io/streamDocumentSource.js";
import { StringDocumentSource } from "../../io/stringDocumentSource.js";
import { utf8Chunks } from "./utf8ChunkWriter.js";
import { collectStorageText } from "./storageFailureOutput.js";
import { DataFactory as RdfDataFactory } from "../rdfjs/dataModel.js";
import { languageTagKind } from "../parsing/languageTag.js";
import { snapshotAxioms, sortedStructuralValues } from "./snapshotValues.js";

const configurations = new WeakMap();
const normativeKinds = new Set(OWL_OBJECT_KINDS);
const swrlKinds = new Set(OWL_OBJECT_KINDS_WITH_SWRL);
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

/** Project actual writer terms through the same language/typed overloads as
 * the RDF reader. Both direct annotations and class expressions can carry
 * those literals. Keep each side a set independently of its iteration order. */
function mappedLiteralReplacements(terms, factory) {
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

function mergedProjectionMembers() {
  throw new OWLOntologyStorageError(
    "RDF literal mapping merges rules, singleton relations, atoms, operands or annotations",
    { reason: "ONTOLOGY_NOT_REPRESENTABLE" },
  );
}

function projectedFamilies(rules, singletons, replacements, factory) {
  if (!replacements.size) return [...rules, ...singletons];
  const expected = new StructuralSet();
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
    const candidate = swrlRule(
      rule.body.map(atom),
      rule.head.map(atom),
      rule.annotations.map(project),
    );
    if (
      candidate.body.length !== rule.body.length ||
      candidate.head.length !== rule.head.length ||
      candidate.annotations.length !== rule.annotations.length
    )
      mergedProjectionMembers();
    expected.add(candidate);
  }
  for (const relation of singletons) {
    expected.add(project(relation));
  }
  if (expected.size !== rules.length + singletons.length)
    mergedProjectionMembers();
  // Rebuilding a set often preserves the containing atom while merging two
  // of its operands. Check each rebuilt node once, including shared predicates.
  for (const [original, projected] of transformed) {
    if (original === projected || Array.isArray(original)) continue;
    for (const field of structuralFields.get(original.kind))
      if (
        Array.isArray(original[field]) &&
        original[field].length !== projected[field].length
      )
        mergedProjectionMembers();
  }
  return [...expected];
}

export function selectRdfProjection(
  snapshot,
  behaviorProfileId,
  captureImports,
) {
  if (
    !javaTraversalEnabled() ||
    !usesJavaRdfHandlerOrder(behaviorProfileId, "compatible")
  )
    return null;
  const rules = [],
    singletons = [];
  for (const axiom of snapshotAxioms(snapshot)) {
    if (axiom.kind === OWLObjectKind.SWRL_RULE) rules.push(axiom);
    else if (isSingletonRdfRelation(axiom)) singletons.push(axiom);
  }
  if (!rules.length && !singletons.length) return null;
  // Capture before the first await. Even an unresolved authored import
  // belongs to the expected set, independently of any visible signature.
  const imports = new Set();
  for (const { iri } of snapshot.authoredImportDeclarations)
    imports.add(javaSynonym(iri.value));
  const signature = imports.size ? captureImports?.() : undefined;
  return { rules, singletons, signature, imports, behaviorProfileId };
}

async function checkProjectedImports(expected, actual) {
  const turn = new CooperativeTurn();
  for (const [keys, other, change] of [
    [actual, expected, "introduced"],
    [expected, actual, "omitted"],
  ]) {
    for (const iri of keys.keys()) {
      if (turn.due()) await turn.wait();
      if (!other.has(iri))
        throw new OWLOntologyStorageError(
          "The serialized RDF document changed the effective imports",
          {
            reason: "ONTOLOGY_NOT_REPRESENTABLE",
            importIRI: iri,
            cause: new Error(`The writer ${change} import ${iri}`),
          },
        );
    }
  }
}

// Compare the affected families together, in one anonymous-individual
// mapping. Read the actual storer order before either sink can observe it.
export async function verifyRdfStorageProjection(
  projection,
  dataset,
  format,
  fragments,
  stringTarget,
  parse,
) {
  if (!projection) return fragments;
  const { rules, singletons, signature, behaviorProfileId } = projection;
  const terms = readMappedRuleLiterals(dataset);
  const dataFactory = new OWLDataFactory({ behaviorProfileId });
  const replacements = mappedLiteralReplacements(terms, dataFactory);
  // A folded union or intersection can temporarily contain one operand.
  // Let the projection compare cardinalities before reporting the merge.
  const expected = projectedFamilies(
    rules,
    singletons,
    replacements,
    replacements.size
      ? createSourcePreservingDataFactory(dataFactory)
      : dataFactory,
  );

  const configuration = new OWLOntologyLoaderConfiguration({
    behaviorProfileId,
    format,
    parsingMode: "compatible",
    loadAnnotationAxioms: true,
    rdfDatasetGraphPolicy: "requireSingleGraph",
    collectWarnings: false,
    remoteImports: false,
    remoteJsonLdContexts: false,
  });
  let ontology, prepared;
  const checkedText = stringTarget
    ? collectStorageText(fragments(), { retainFailurePrefix: false })
    : undefined;
  const source = stringTarget
    ? new StringDocumentSource(checkedText, { format })
    : new StreamDocumentSource(() => utf8Chunks(fragments()), { format });
  try {
    const { dataset: parsed, baseIRI } = await parse(source, configuration);
    prepared = await new RdfToOwlTranslator({ dataFactory }).prepare(
      parsed,
      { baseIRI, configuration },
      true,
    );
    await checkProjectedImports(projection.imports, prepared.imports);
    const provisional = prepared.deferOntologyIdentity
      ? undefined
      : prepared.ontology.getOntologyID();
    const visible = signature && ((check) => signature(check, provisional));
    ({ ontology } = await prepared.reconstruct([], [], false, visible));
  } catch (cause) {
    if (!(cause instanceof OWLParserError)) throw cause;
    throw new OWLOntologyStorageError(
      singletons.length
        ? "The RDF graph cannot reconstruct the singleton relations"
        : "The RDF graph cannot reconstruct the scoped SWRL rules",
      { reason: "ONTOLOGY_NOT_REPRESENTABLE", cause },
    );
  } finally {
    prepared?.dispose();
  }
  const actualValues = [...ontology.getAxiomsByType(OWLObjectKind.SWRL_RULE)];
  for (const axiom of ontology.getAxioms())
    if (isSingletonRdfRelation(axiom)) actualValues.push(axiom);
  if (!compareRdfProjectionCollections(expected, actualValues))
    throw new OWLOntologyStorageError(
      singletons.length
        ? "RDF reconstruction changes the projected singleton relations or scoped rules"
        : "RDF reconstruction changes the projected SWRL rules",
      { reason: "ONTOLOGY_NOT_REPRESENTABLE" },
    );
  return stringTarget ? () => [checkedText] : fragments;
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
