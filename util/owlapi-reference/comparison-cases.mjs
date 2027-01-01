import {
  assertFixturePin,
  comparisonCatalogue,
  comparisonFixtureIndex,
  comparisonWitnesses,
  declaredIdentity,
  documentIdentity,
  generatedFixture,
} from "./comparison-fixtures.mjs";
import {
  comparisonIdentity,
  matchesOntologyClosure,
  sha256,
} from "./comparison-evidence.mjs";
import { corpusWitnessLimit } from "./comparison-functional-witness.mjs";
import { scopedRuleExpectation } from "./comparison-scoped-swrl.mjs";
import { oracleVersion, pinnedSourceOracle } from "./comparison-oracle.mjs";
import { configurationComparisonCases } from "./comparison-configuration.mjs";
import { mutationComparisonCases } from "./comparison-mutation.mjs";
import { loadPublicationComparisonCase } from "./comparison-load-publication.mjs";
import { storageComparisonCases } from "./comparison-storage.mjs";
import { literalConstructionComparisonCase } from "./comparison-literal-construction.mjs";
import { queryComparisonCases } from "./comparison-query.mjs";
import { parserBehaviorComparisonCases } from "./comparison-parser-behavior.mjs";
import { profileIdentityComparisonCase } from "./comparison-profile-identity.mjs";
import { localityBehaviorComparisonCase } from "./comparison-locality.mjs";
import { xmlProviderComparisonCase } from "./comparison-xml-provider.mjs";
import { jsonLdComparisonCases } from "./comparison-jsonld.mjs";
import { transportComparisonCases } from "./comparison-transport.mjs";
import { writerComparisonCases } from "./comparison-writer.mjs";
import { profileComparisonCases } from "./comparison-profile.mjs";
import {
  ifcowlInputId,
  ifcowlImportClosure,
  ifcowlMappedInputsSha256,
  ifcowlMappedStrictRefusal,
  ifcowlMappedWriteRefusal,
  ifcowlRecordedInputsSha256,
  ifcowlSingletonUnionScope,
  recordedIfcowlMismatch,
  recordedIfcowlSuite,
} from "./comparison-ifcowl.mjs";
import {
  rdfXmlExpansionKind,
  rdfXmlDerivationSource,
} from "./comparison-rdfxml-expansion.mjs";

export const javaProfile = "java-owlapi-5.5.1";
export const normativeProfile = "normative-v1";
// The paired benchmark admits its large pinned RDF/XML documents under a bounded loader configuration.
const standardBenchmarkDocumentBytes = 32 * 1024 ** 2;
const largeBenchmarkDocumentBytes = 64 * 1024 ** 2;
export const literalScenarios = [
  "large-literal-roundtrip",
  "large-literal-rendering",
];
export const selectsWriter = ({ suite, scenario }) =>
  suite === "rdfxml-writer" || scenario === "rdfxml-writer";
export const selectsVowl = ({ suite, scenario }) =>
  suite === "canonical-vowl-dl" || scenario === "canonical-vowl-dl";
export const selectsPublicBehavior = ({ suite, scenario }) =>
  suite === "public-api-behavior" || scenario === "public-api-behavior";

// Historical XML replay has its own input contract.
const originalIdmp = comparisonCatalogue.fixtures.find(
  ({ id }) => id === "pistoia-idmp",
);
const stockXmlEntityLimitRefusal = {
  dependentStageReason: "expected-xml-entity-limit",
  js: {
    category: "RESOURCE_LIMIT_EXCEEDED",
    resource: "maxTotalEntityCodeUnits",
    limit: 100_000,
  },
  java: {
    category: "UnparsableOntologyException",
    diagnosticCode: "JAXP00010004",
    resource: "jdk.xml.totalEntitySizeLimit",
  },
};
function normativeXmlLimit(control, parsingMode) {
  const strict = parsingMode === "strict";
  return {
    dependentStageReason: strict
      ? "expected-undeclared-ontology-annotation"
      : "expected-native-xml-entity-limit",
    authority: strict
      ? "https://www.w3.org/TR/owl2-mapping-to-rdf/#Parsing_of_Annotations"
      : "docs/compatibility/behavior-profiles.md#configuration-and-resource-defaults",
    js: control[parsingMode],
    java: stockXmlEntityLimitRefusal.java,
  };
}
const profileSelections = [
  { behaviorProfileId: javaProfile, parsingMode: "compatible" },
  { behaviorProfileId: normativeProfile, parsingMode: "compatible" },
  { behaviorProfileId: normativeProfile, parsingMode: "strict" },
];
const smokeIds = new Set([
  "entsoe-cgmes-eq",
  "etsi-saref-core",
  "cgmes-range-less",
]);
const memoryIds = new Set([
  "obo-fovt",
  "obo-iceo",
  "obo-cido",
  "obo-clo",
  "obo-vbo",
  "obo-mro",
]);

function importedDocuments(
  input,
  all,
  standIns,
  policy,
  requireMappedImports = false,
) {
  const mappings = new Map();
  const seen = new Set();
  const documents = new Map();
  const add = (iri, document) => {
    if (mappings.has(iri) && mappings.get(iri) !== document) {
      throw new Error(`Conflicting exact import alias ${iri}`);
    }
    mappings.set(iri, document);
  };
  const visit = (fixture) => {
    if (seen.has(fixture.id)) return;
    seen.add(fixture.id);
    if (requireMappedImports) {
      assertFixturePin(fixture);
      if (
        fixture.acquisition === "unavailable" ||
        fixture.syntaxCoverage?.pairing === "unsupported"
      )
        throw new Error(`Unsupported measurement input ${fixture.id}`);
      if (documents.has(fixture.documentIRI))
        throw new Error(`Conflicting document IRI ${fixture.documentIRI}`);
      documents.set(fixture.documentIRI, declaredIdentity(fixture));
    }
    const imports =
      policy === "mapped"
        ? (fixture.mappedImports ?? fixture.imports)
        : fixture.imports;
    for (const id of imports ?? []) {
      if (!all.has(id)) {
        if (requireMappedImports)
          throw new Error(`Missing mapped import ${id} for ${fixture.id}`);
        continue;
      }
      const dependency = all.get(id);
      const {
        importIRIs = [dependency.ontologyIRI, dependency.documentIRI].filter(
          Boolean,
        ),
      } = dependency;
      if (
        requireMappedImports &&
        (!Array.isArray(importIRIs) ||
          !importIRIs.length ||
          importIRIs.some(
            (iri) =>
              typeof iri !== "string" ||
              !URL.canParse(iri) ||
              /[<>\s]/u.test(iri),
          ))
      )
        throw new Error(`Invalid import alias for ${dependency.id}`);
      for (const alias of importIRIs) {
        if (alias) add(alias, dependency);
      }
      visit(dependency);
    }
  };
  if (policy !== "none") visit(input);
  const { expectedImportIds, expectedClosure: expected } =
    input.verification ?? {};
  // Two revisions may declare the same ontology. Require the selected document
  // IDs as well as the ontology identities observed by the manager.
  if (
    requireMappedImports &&
    expectedImportIds &&
    comparisonIdentity([input.id, ...expectedImportIds].sort()) !==
      comparisonIdentity([...seen].sort())
  )
    throw new Error(`Invalid mapped closure for ${input.id}`);
  if (
    requireMappedImports &&
    expected !== undefined &&
    (!Array.isArray(expected) ||
      !matchesOntologyClosure([...documents.values()], expected))
  )
    throw new Error(`Invalid mapped closure for ${input.id}`);
  if (policy === "recorded") {
    for (const { iri, collections } of standIns) {
      if (!collections.includes(input.collection)) continue;
      if (/[<>\r\n]/u.test(iri) || !/^https?:\/\//u.test(iri)) {
        throw new Error("Stand-in requires an exact HTTP ontology IRI");
      }
      add(
        iri,
        generatedFixture(iri, iri, "functional", `Ontology(<${iri}>)\n`),
      );
    }
  }
  return [...mappings.entries()].sort(([left], [right]) =>
    left < right ? -1 : left === right ? 0 : 1,
  );
}

function rootFirstClosure(input) {
  const members = Array.from(input.verification.expectedClosure, (member) => ({
    ...member,
  }));
  const root = comparisonIdentity(declaredIdentity(input));
  const index = members.findIndex(
    (member) => comparisonIdentity(member) === root,
  );
  members.unshift(...members.splice(index, 1));
  return members;
}

export { documentIdentity };

/** Bind both variants to one transport for the selected syntax and clock. */
export function balancedTransport(entry, choice) {
  const stream = ["rdfxml", "turtle"].includes(entry.definition.input.syntax);
  if (choice === undefined) return stream ? "stream" : "string";
  if (choice !== "auto") return choice;
  return stream ? "lazy-stream" : "eager-string";
}

const importIdentities = (imports) =>
  imports.map(([ontologyIRI, document]) => ({
    ontologyIRI,
    ...documentIdentity(document),
  }));

const pinnedScenarioInputs = (() => {
  const canonicalInputs = new Map(
    [...comparisonCatalogue.fixtures, ...comparisonWitnesses].map((input) => [
      input.id,
      input,
    ]),
  );
  // Alternate catalogues can supply documents, never their own exceptions.
  // Snapshot reviewed obligations with the canonical graph before selection.
  const scoped = comparisonCatalogue.fixtures.filter(
    ({ verification }) =>
      verification?.scenarios || verification?.expectedClosure,
  );
  const identity = (id, policy) => {
    const input = canonicalInputs.get(id);
    return comparisonIdentity({
      input: documentIdentity(input),
      imports: importIdentities(
        importedDocuments(
          input,
          canonicalInputs,
          comparisonCatalogue.standIns,
          policy,
        ),
      ),
    });
  };
  return new Map(
    scoped.map(({ id, verification }) => {
      const controls = structuredClone(verification.scenarios ?? {});
      const recorded =
        verification.expectedClosure ||
        controls.nativeClosureWriter ||
        controls.recordedXmlLimit ||
        controls.recordedHeaderCollision;
      return [
        id,
        { controls, recorded: recorded ? identity(id, "recorded") : undefined },
      ];
    }),
  );
})();

function literalCases(request) {
  const rendering = request.scenario === "large-literal-rendering";
  if (
    request.input ||
    request.suite ||
    request.javaTurtle ||
    request.javaXml ||
    request.imports ||
    (rendering && (request.format || request.parsingMode)) ||
    (request.profile && request.profile !== javaProfile) ||
    (request.parsingMode && request.parsingMode !== "compatible")
  ) {
    throw new Error(
      "The large-literal scenario owns its generated input and both profile controls",
    );
  }
  const character = "x";
  const length = 32 * 1024 * 1024 + 1;
  const lexicalForm = character.repeat(length);
  const literalSha256 = sha256(lexicalForm);
  const formats = ["functional", "rdfxml", "owlxml", "turtle"];
  if (request.format && !formats.includes(request.format)) {
    throw new Error("Unknown large-literal document format");
  }
  const variants = rendering
    ? ["manchester-render"]
    : request.format
      ? [request.format]
      : formats;
  return variants.map((syntax) => {
    const input = { id: `large-literal/${syntax}` };
    const definition = {
      schemaVersion: 1,
      scenario: request.scenario,
      scenarioVersion: 1,
      observationPoint: rendering
        ? "manchester-object-render"
        : "model-save-and-reload",
      input,
      literal: {
        character,
        length,
        literalSha256,
        ...(rendering
          ? {
              renderedBytes: length + 2,
              renderedSha256: sha256(`"${lexicalForm}"`),
              normativeOutputByteLimit: 32 * 1024 * 1024,
            }
          : {
              syntax,
              ontologyIRI: "urn:resources:large",
              subjectIRI: "urn:resources:subject",
            }),
      },
      behaviorProfileId: javaProfile,
      ...(rendering ? {} : { parsingMode: "compatible" }),
    };
    return {
      caseId: comparisonIdentity(definition),
      definition,
      input,
      imports: [],
      behaviorDecisionId: "BEHAVIOR-RESOURCE-ACCEPTANCE",
    };
  });
}

/** Expand named inputs, operations and exact loader settings independently of run evidence. */
export function comparisonCases(request, catalogue) {
  return selectCases(request, catalogue, false);
}

/** Current measurements must resolve every mapped edge, including suite defaults.
 * Historical and behavior selections can describe incomplete inputs. */
export function measurementCases(request, catalogue) {
  return selectCases(request, catalogue, true);
}

function selectCases(request, catalogue = comparisonCatalogue, measurement) {
  if (request.suite === recordedIfcowlSuite) {
    if (
      [
        "input",
        "scenario",
        "profile",
        "parsingMode",
        "imports",
        "javaTurtle",
        "javaXml",
        "format",
      ].some((key) => request[key] !== undefined)
    ) {
      throw new Error(
        "The recorded ifcOWL control owns its input and loader settings",
      );
    }
    const [recorded] = comparisonCases(
      {
        input: ifcowlInputId,
        profile: javaProfile,
        imports: "recorded",
        scenario: "direct-load",
      },
      catalogue,
    );
    const { input, imports } = recorded.definition;
    if (comparisonIdentity({ input, imports }) !== ifcowlRecordedInputsSha256) {
      throw new Error(
        "The recorded ifcOWL control requires the exact historical inputs",
      );
    }
    const definition = {
      ...recorded.definition,
      observationPoint: "recorded-ifcowl-incomplete-imports",
      measurements: ["behavior"],
      requiredImportClosure: ifcowlImportClosure("recorded"),
      expectedRecordedIfcowlMismatch: structuredClone(recordedIfcowlMismatch),
    };
    return [
      { ...recorded, definition, caseId: comparisonIdentity(definition) },
    ];
  }
  if (literalScenarios.includes(request.scenario)) return literalCases(request);
  if (selectsPublicBehavior(request))
    return [
      ...configurationComparisonCases(request),
      ...mutationComparisonCases(),
      loadPublicationComparisonCase(),
      ...storageComparisonCases(),
      literalConstructionComparisonCase(),
      ...queryComparisonCases(),
      ...parserBehaviorComparisonCases(),
      profileIdentityComparisonCase(),
      localityBehaviorComparisonCase(),
      xmlProviderComparisonCase(),
      ...jsonLdComparisonCases(),
      ...transportComparisonCases(),
    ];
  if (selectsWriter(request)) return writerComparisonCases(request);
  if (selectsVowl(request))
    return profileComparisonCases(request, pinnedSourceOracle());
  if (request.format)
    throw new Error("Format selection applies to large-literal round trips");
  if (catalogue.schemaVersion !== 1)
    throw new Error("Unsupported comparison catalogue");
  const inputIds = [request.input ?? []].flat();
  const pairedCorpus = request.suite === "paired-corpus";
  const selectsInputs = inputIds.length > 0;
  if (!pairedCorpus && Boolean(request.suite) === selectsInputs) {
    throw new Error("Select exactly one comparison suite or input");
  }
  if (
    pairedCorpus &&
    ((request.scenario && request.scenario !== "direct-load") ||
      (request.imports && request.imports !== "mapped"))
  ) {
    throw new Error("The paired corpus uses direct loads and mapped imports");
  }
  const scenarios = ["direct-load", "closure-roundtrip"];
  const strictFirst = request.scenario === "strict-first";
  if (
    request.scenario &&
    !strictFirst &&
    !scenarios.includes(request.scenario)
  ) {
    throw new Error(`Unknown comparison scenario ${request.scenario}`);
  }
  if (
    strictFirst &&
    request.parsingMode &&
    request.parsingMode !== "compatible"
  ) {
    throw new Error("The strict-first scenario requires a compatible retry");
  }
  if (
    request.imports !== undefined &&
    !["recorded", "mapped", "none"].includes(request.imports)
  )
    throw new Error("Unknown comparison import policy");
  if (
    request.javaXml !== undefined &&
    !["stock", "historical-idmp"].includes(request.javaXml)
  ) {
    throw new Error("Unknown native XML configuration");
  }
  const inputs = [...catalogue.fixtures, ...comparisonWitnesses];
  const all = comparisonFixtureIndex(inputs);
  if (
    pairedCorpus &&
    (!Array.isArray(catalogue.pairedCorpus) || !catalogue.pairedCorpus.length)
  )
    throw new Error(
      "The paired corpus requires a nonempty roster of pinned roots",
    );
  const selectedIds =
    pairedCorpus && !selectsInputs ? catalogue.pairedCorpus : inputIds;
  if (
    pairedCorpus &&
    selectedIds.some(
      (id) =>
        !catalogue.pairedCorpus.includes(all.get(id)?.id) &&
        !(all.get(id)?.role === "root" && all.get(id)?.syntaxCoverage),
    )
  )
    throw new Error("Selected input is outside the paired corpus");
  const selected = selectedIds.length
    ? selectedIds.map((id) => {
        const fixture = all.get(id);
        if (!fixture) throw new Error(`Unknown comparison input ${id}`);
        return fixture;
      })
    : inputs.filter(({ id, suite }) => {
        if (request.suite === "smoke") return smokeIds.has(id);
        if (request.suite === "memory") return memoryIds.has(id);
        return suite === request.suite;
      });
  if (new Set(selected).size !== selected.length)
    throw new Error("Duplicate comparison input");
  if (
    pairedCorpus &&
    selected.some((f) => f.role !== "root" || f.acquisition === "unavailable")
  )
    throw new Error("The paired corpus requires available root fixtures");
  if (selected.length === 0)
    throw new Error("No inputs match the requested comparison selection");
  if (
    selected.some(
      ({ syntaxCoverage }) => syntaxCoverage?.pairing === "unsupported",
    ) &&
    (selected.length !== 1 ||
      (request.scenario && request.scenario !== "direct-load"))
  )
    throw new Error(
      "Select the native OBO control alone for a direct-load behavior observation",
    );
  if (
    request.javaTurtle !== undefined &&
    (request.javaTurtle !== "owlapi" ||
      selected.some(({ syntax }) => syntax !== "turtle"))
  ) {
    throw new Error("The OWLAPI Turtle parser variant requires Turtle inputs");
  }
  if (
    request.javaXml === "historical-idmp" &&
    (selected.length !== 1 ||
      selected[0].id !== originalIdmp.id ||
      selected[0].sha256 !== originalIdmp.sha256)
  ) {
    throw new Error(
      "The historical XML settings require the exact reviewed IDMP input",
    );
  }
  const profiles =
    strictFirst || request.profile || request.parsingMode
      ? [
          {
            behaviorProfileId: request.profile ?? normativeProfile,
            parsingMode: request.parsingMode ?? "compatible",
          },
        ]
      : pairedCorpus
        ? [
            ...profileSelections,
            { behaviorProfileId: javaProfile, parsingMode: "strict" },
          ]
        : selected.every(({ source }) => source.kind === rdfXmlExpansionKind)
          ? [profileSelections[0]]
          : request.suite
            ? profileSelections
            : [profileSelections[1]];
  for (const { behaviorProfileId, parsingMode } of profiles) {
    if (
      ![normativeProfile, javaProfile].includes(behaviorProfileId) ||
      !["strict", "compatible"].includes(parsingMode)
    ) {
      throw new Error("Unknown comparison profile or parsing mode");
    }
  }
  return selected.flatMap((input) => {
    const derivation = rdfXmlDerivationSource(input, catalogue);
    const expansion =
      derivation?.kind === rdfXmlExpansionKind ? derivation : undefined;
    const verification = input.verification;
    const policy =
      request.imports ??
      (pairedCorpus ||
      expansion ||
      (request.suite === "prospects" && verification?.mapProspectImports)
        ? "mapped"
        : "recorded");
    const imports = importedDocuments(
      input,
      all,
      catalogue.standIns,
      policy,
      measurement && policy === "mapped",
    );
    const admittedInputs = {
      input: documentIdentity(input),
      imports: importIdentities(imports),
    };
    const { controls = {}, recorded: frozenInputs } =
      pinnedScenarioInputs.get(input.id) ?? {};
    const matchesRecordedInputs =
      frozenInputs !== undefined &&
      frozenInputs === comparisonIdentity(admittedInputs);
    const exactRecordedInputs = policy === "recorded" && matchesRecordedInputs;
    const exactMappedIfcowlInputs =
      policy === "mapped" &&
      controls.mappedSingletonUnions === true &&
      ifcowlMappedInputsSha256 === comparisonIdentity(admittedInputs);
    const hasMappedHttpImports = imports.some(([, document]) =>
      /^https?:/u.test(document.documentIRI),
    );
    const largePairedXml =
      pairedCorpus &&
      input.syntax === "rdfxml" &&
      input.byteLength > standardBenchmarkDocumentBytes;
    const normativeLoaderOptions = {
      ...(hasMappedHttpImports
        ? { remoteImports: true, remoteJsonLdContexts: false }
        : {}),
      ...(largePairedXml
        ? {
            maxInputBytes: largeBenchmarkDocumentBytes,
            maxExpandedXmlBytes: largeBenchmarkDocumentBytes,
          }
        : {}),
    };
    const includeClosure =
      !pairedCorpus &&
      (input.closure ||
        (request.suite === "prospects" && input.role === "root"));
    const selectedScenarios = request.scenario
      ? [request.scenario]
      : request.suite && includeClosure
        ? scenarios
        : [scenarios[0]];
    return selectedScenarios.flatMap((scenario) =>
      profiles.map((profile) => {
        const upstreamControl =
          scenario === "direct-load" &&
          policy === "recorded" &&
          !request.javaTurtle
            ? controls.upstreamProfile
            : undefined;
        if (
          upstreamControl &&
          comparisonIdentity(admittedInputs) !== upstreamControl.inputsSha256
        ) {
          throw new Error(
            `Upstream profile control requires the exact pinned inputs for ${input.id}`,
          );
        }
        const normativeMappedIfcowl =
          exactMappedIfcowlInputs &&
          profile.behaviorProfileId === normativeProfile &&
          !strictFirst &&
          !request.javaTurtle;
        const expectedDifferences =
          normativeMappedIfcowl && profile.parsingMode === "compatible"
            ? ifcowlSingletonUnionScope(scenario)
            : undefined;
        const expectedJsRdfXmlWriteRefusal =
          scenario === "closure-roundtrip" &&
          profile.behaviorProfileId === normativeProfile &&
          profile.parsingMode === "compatible"
            ? normativeMappedIfcowl
              ? ifcowlMappedWriteRefusal
              : exactRecordedInputs
                ? controls.normativeWriteRefusal
                : undefined
            : undefined;
        const checksDeclaredClosure =
          scenario === "closure-roundtrip" &&
          input.closure &&
          verification?.expectedClosure &&
          matchesRecordedInputs;
        // The exact round trip preserves the admitted axiom set. Keep the
        // unconfigured native writer result as a separate observation.
        const checkExactClosureWriter =
          scenario === "closure-roundtrip" &&
          (expectedJsRdfXmlWriteRefusal !== undefined ||
            checksDeclaredClosure ||
            (((controls.nativeClosureWriter && exactRecordedInputs) ||
              exactMappedIfcowlInputs) &&
              profile.behaviorProfileId === javaProfile &&
              profile.parsingMode === "compatible"));
        let expectedLoadRefusals;
        const compatibleJava =
          profile.behaviorProfileId === javaProfile &&
          profile.parsingMode === "compatible";
        if (expansion && (scenario !== "direct-load" || policy !== "mapped")) {
          throw new Error(
            "Entity-free RDF/XML requires a direct load with mapped imports",
          );
        }
        // Revision 67 witnesses cover acquisition sources as well as bytes.
        const sourcesPin = controls.mappedXmlLimitSourcesSha256;
        if (
          upstreamControl &&
          profile.behaviorProfileId === normativeProfile &&
          profile.parsingMode === "strict"
        ) {
          const { closure, axioms, predicate, object } = upstreamControl;
          const [identity] = closure;
          expectedLoadRefusals = {
            dependentStageReason: "expected-undeclared-ontology-annotation",
            authority:
              "https://www.w3.org/TR/owl2-mapping-to-rdf/#Parsing_of_Annotations",
            js: {
              category: "UNSUPPORTED_CONSTRUCT",
              statement: {
                graph: "",
                subject: identity.ontologyIRI,
                predicate,
                objectSha256: sha256(object),
              },
            },
            java: { oracleVersion, identity, axioms, closure },
          };
        } else if (normativeMappedIfcowl && profile.parsingMode === "strict") {
          expectedLoadRefusals = ifcowlMappedStrictRefusal;
        } else if (
          scenario === "direct-load" &&
          compatibleJava &&
          policy === "mapped" &&
          !request.javaTurtle &&
          sourcesPin !== undefined &&
          sourcesPin ===
            comparisonIdentity({
              ...admittedInputs,
              sources: [
                input.source,
                ...imports.map(([, document]) => document.source),
              ],
            })
        ) {
          expectedLoadRefusals = stockXmlEntityLimitRefusal;
        } else if (
          (scenario === "direct-load" || scenario === "closure-roundtrip") &&
          exactRecordedInputs
        ) {
          if (
            controls.recordedXmlLimit &&
            request.javaXml !== "historical-idmp"
          ) {
            if (compatibleJava)
              expectedLoadRefusals = stockXmlEntityLimitRefusal;
            else if (profile.behaviorProfileId === normativeProfile)
              expectedLoadRefusals = normativeXmlLimit(
                controls.recordedXmlLimit,
                profile.parsingMode,
              );
          } else if (
            controls.recordedHeaderCollision &&
            compatibleJava &&
            !request.javaTurtle
          ) {
            expectedLoadRefusals = {
              dependentStageReason: "expected-rdf-header-id-collision",
              js: {
                category: "ONTOLOGY_STATE_INVALID",
                reason: "RDF_HEADER_ID_COLLISION",
                collisionIdentities: imports.map(([ontologyIRI]) => ({
                  ontologyIRI,
                  versionIRI: null,
                })),
              },
              java: { category: "OWLOntologyAlreadyExistsException" },
            };
          }
        }
        // Reopened blocks retain the hashed definition, not the catalogue.
        // Admission compared the declared set without relying on its order.
        const measuredClosure =
          measurement &&
          policy === "mapped" &&
          scenario === "direct-load" &&
          !expectedLoadRefusals &&
          verification?.expectedClosure
            ? rootFirstClosure(input)
            : undefined;
        const requiredImportClosure = expansion
          ? structuredClone(
              expansion.expectedClosure ??
                [
                  input.documentIRI,
                  ...new Set(imports.map(([, member]) => member.ontologyIRI)),
                ].map((ontologyIRI) => ({ ontologyIRI, versionIRI: null })),
            )
          : upstreamControl && !expectedLoadRefusals
            ? structuredClone(upstreamControl.closure)
            : exactMappedIfcowlInputs && !strictFirst && !expectedLoadRefusals
              ? ifcowlImportClosure("mapped")
              : measuredClosure;
        const expectedScopedRules = scopedRuleExpectation(
          input,
          scenario,
          profile,
          policy,
        );
        const definition = {
          schemaVersion: 1,
          scenario,
          ...(scenario === "direct-load" &&
          (verification?.compareMappedModels || measuredClosure?.length > 1)
            ? { compareMappedModels: true }
            : {}),
          ...(expectedScopedRules ? { expectedScopedRules } : {}),
          scenarioVersion: scenario === "direct-load" ? 1 : 2,
          observationPoint:
            scenario === "strict-first"
              ? "public-strict-then-compatible-load"
              : scenario === "direct-load"
                ? "public-direct-load"
                : "merged-closure-roundtrip",
          ...(strictFirst ? { loadSequence: ["strict", "compatible"] } : {}),
          ...admittedInputs,
          ...(input.syntaxCoverage
            ? {
                syntaxCoverage: input.syntaxCoverage,
                ...(input.syntaxCoverage.pairing === "unsupported"
                  ? { measurements: ["behavior"] }
                  : {}),
              }
            : {}),
          ...(checksDeclaredClosure &&
          profile.behaviorProfileId === normativeProfile
            ? {
                expectedClosure: verification.expectedClosure,
                allowedSourceDiagnostics: verification.allowedSourceDiagnostics,
              }
            : {}),
          importPolicy: policy,
          ...(requiredImportClosure ? { requiredImportClosure } : {}),
          ...(expansion
            ? {
                originalRdfXml: {
                  document: documentIdentity(expansion.original),
                  recipe: expansion.recipe,
                  limits: expansion.limits,
                },
              }
            : {}),
          ...((hasMappedHttpImports || largePairedXml) &&
          profile.behaviorProfileId === normativeProfile
            ? { jsLoaderOptions: normativeLoaderOptions }
            : {}),
          ...(request.javaXml === "historical-idmp"
            ? { javaXml: request.javaXml }
            : {}),
          ...(request.javaTurtle ? { javaTurtle: request.javaTurtle } : {}),
          ...(expectedDifferences ? { expectedDifferences } : {}),
          ...(expectedJsRdfXmlWriteRefusal
            ? {
                expectedJsRdfXmlWriteRefusal: structuredClone(
                  expectedJsRdfXmlWriteRefusal,
                ),
              }
            : {}),
          ...(checkExactClosureWriter
            ? { javaRdfXml: { addMissingTypes: false, observeDefault: true } }
            : {}),
          ...(expectedLoadRefusals
            ? {
                measurements: ["behavior"],
                expectedLoadRefusals: structuredClone(expectedLoadRefusals),
              }
            : {}),
          ...profile,
        };
        const caseId = comparisonIdentity(definition);
        const functionalWitnessLimit = pairedCorpus
          ? corpusWitnessLimit(caseId, input, definition)
          : undefined;
        return {
          caseId,
          definition,
          input,
          imports,
          ...(functionalWitnessLimit === undefined
            ? {}
            : { functionalWitnessLimit }),
          ...(expansion ? { originalRdfXml: expansion.original } : {}),
        };
      }),
    );
  });
}
