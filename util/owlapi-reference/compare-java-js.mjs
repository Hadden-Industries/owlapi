import { RuntimeResolutionError } from "../performance/runtime-resolution.mjs";
import {
  comparisonJsWorker,
  prepareComparisonRuntime,
} from "./comparison-js-worker.mjs";
import assert from "node:assert/strict";
import { jsonEquals } from "../../scripts/canonical-json.mjs";
import { arch, cpus, homedir, release, tmpdir } from "node:os";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  PACKAGE_NAME,
  PACKAGE_VERSION,
} from "../../scripts/package-identity.mjs";
import { admitInstalledCandidate } from "../performance/subject.mjs";
import { readConsumerControls } from "../performance/runtime-index.mjs";
import {
  ControllerDrainError,
  withComparisonHostLock,
  withComparisonHostProducerLock,
} from "../../scripts/comparison-host-lock.mjs";
import {
  campaignEnvironment,
  campaignToolchain,
  campaignSubject,
  comparisonCampaignPaths,
  matchingPilotHost,
  publishCampaignRecord,
  retainedCampaignSubject,
} from "./comparison-campaign.mjs";
import {
  analyzeBalancedLoads,
  balancedParticipants,
} from "./comparison-blocks.mjs";
import {
  measuresCampaign,
  usesJavaRdfLoad,
  selectComparisonEnvelope,
  comparisonLoadSettings,
  recordedPeakBudget,
  replayComparisonMemory,
  resolveComparisonMemory,
} from "./comparison-envelopes.mjs";
import {
  ontologyTimePosition,
  peakWorkingSetVerdict,
} from "./comparison-verdicts.mjs";
import { captureHarnessIdentity } from "./comparison-report-git.mjs";
import {
  fetchRegistryMetadata,
  installRegistryConsumer,
  verifyRegistryInstallation,
} from "../../scripts/public-registry-consumer.mjs";
import {
  comparisonCatalogue,
  resolveComparisonFixture,
  verifyPinnedFile,
} from "./comparison-fixtures.mjs";
import {
  comparisonIdentity,
  comparisonImportRequests,
  currentHarnessIdentity,
  exactComparedDocuments,
  matchesComparisonImportClosure,
  matchesOntologyClosure,
  measuredMethodPaths,
  publishComparisonFile,
  publishComparisonJson,
  readCompletedComparisonFile,
  recordedNativeRdfXmlRoundTrip,
  sha256,
  isRetryableStrictRefusal,
} from "./comparison-evidence.mjs";
import { assertFunctionalWitnessObservation } from "./comparison-functional-witness.mjs";
import {
  admitPinnedSourceClasspath,
  admitReleasedClasspath,
  verifyCompiledOracle,
  comparisonJavaTools,
  compileComparisonOracle,
  executeComparisonProcess,
  ontologyRequestBytes,
  oracleLockPath,
  oracleVersion,
} from "./comparison-oracle.mjs";
import {
  javaLoadExpected,
  javaWorkerObservation,
  reopenLoadJvms,
} from "./comparison-java-handoff.mjs";
import {
  isolatedLoadReport,
  hasMemoryCheckpoints,
  loadPerformanceReport,
  measureComparisonWorker,
  planJavaLoadSeries,
  readSourceLoadTrial,
  reportSourceLoadSummary,
} from "./comparison-performance.mjs";
import {
  assertMeasurementEnvelope,
  admitsFixedReserve,
  assessCampaignMeasurement,
  backgroundCpuProtocol,
  declaresPerformanceAffinity,
  normalizeBackgroundCpuLimit,
  plannedLoadWorkers,
  sealMeasurementHost,
} from "./comparison-measurement.mjs";
import {
  runBenchmarkApiSemanticsComparison,
  runBenchmarkComparison,
  runBenchmarkIoComparison,
} from "./comparison-benchmarks.mjs";
import {
  isReferenceCapture,
  runReferenceCapture,
} from "./comparison-reference-captures.mjs";
import {
  corpusQualificationRoster,
  corpusQualificationShards,
  installedDependencyGraphIdentity,
  reconcileCorpusReceipts,
} from "./comparison-release-evidence.mjs";
import {
  assertJavaRdfLoadJob,
  balancedConfirmation,
  comparisonNodeHeapFlag,
  balancedSelection,
  resolveBalancedSchedule,
  balancedTransport,
  snapshotCampaign,
  earlyMeasurementPlan,
  measurementProtocol,
  sourceProtocol,
  measurementRoster,
  verifyMeasurementStart,
  runWindowsComparisonJob,
} from "./comparison-job.mjs";
import { normalizeTransportCapture } from "./comparison-transport.mjs";
import {
  matchesRecordedIfcowlMismatch,
  reconcileIfcowlSingletonUnions,
  recordedIfcowlSuite,
} from "./comparison-ifcowl.mjs";
import {
  compareExpandedRdfXmlDocuments,
  matchesOriginalRdfXml,
} from "./comparison-rdfxml-expansion.mjs";
import { runFormatPerformance } from "./comparison-format-performance.mjs";
import { runRdfXmlCorpusComparison } from "./comparison-rdfxml-corpus.mjs";
import { verifyWriterStages } from "./comparison-writer.mjs";
import { verifyProfileStages } from "./comparison-profile.mjs";
import { runCanonicalVowlProfileContract } from "./run-profile-contract.mjs";
import { runWriterConfigurationContract } from "./run-writer-configuration-contract.mjs";
import {
  assertRegistryQualificationOutputDirectory,
  assertSourceQualificationOutputDirectory,
  captureSourceIdentity,
  installedContentDigest,
  installCandidate,
  loadPublicApi,
} from "./comparison-subject.mjs";
import {
  comparisonCases,
  documentIdentity,
  literalScenarios,
  measurementCases,
  normativeProfile,
  selectsPublicBehavior,
  selectsVowl,
  selectsWriter,
} from "./comparison-cases.mjs";

export { comparisonCases };

import { matchesScopedRules } from "./comparison-scoped-swrl.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
export { captureHarnessIdentity, measuredMethodPaths };
const jsWorker = fileURLToPath(
  new URL("./run-comparison-js.mjs", import.meta.url),
);
const processExecPath = process.execPath;
const normativeObservation = {
  configuration: "normativeCopy",
  mutation: "normativeMutation",
  loadPublication: "normativeLoadPublication",
  storage: "normativeStorage",
  literalConstruction: "normativeLiteralConstruction",
  queryBehavior: "normativeQueryBehavior",
  parserBehavior: "normativeParserBehavior",
  profileIdentity: "profileBindings",
  localityBehavior: "normativeLocalityBehavior",
  xmlProvider: "normativeXmlProvider",
  jsonLdFirstStructure: "normativeJsonLdFirstStructure",
  jsonLdContextProvider: "normativeJsonLdContextProvider",
  transport: "normativeTransport",
};
const referenceCheckout = (options) =>
  options.referenceCheckout ?? process.env.OWLAPI_REFERENCE_CHECKOUT;
const referenceDistribution = (options) =>
  options.referenceDistribution ?? process.env.OWLAPI_REFERENCE_DISTRIBUTION;

const matchesNativeVersion = (version, oracle) =>
  version === oracle.version ||
  (oracle.kind === "pinned-source" &&
    typeof version === "string" &&
    version.startsWith(oracle.version + "."));
const errorRecord = (error) => ({
  status: "failed",
  category: error.code ?? error.name,
  message: String(error.message),
});

async function resolvedDocuments(entry, environment, prepare) {
  const cache = new Map();
  const resolveDocument = async (fixture) => {
    if (!cache.has(fixture)) {
      cache.set(fixture, {
        ...documentIdentity(fixture),
        path: await resolveComparisonFixture(fixture, environment, prepare),
      });
    }
    return cache.get(fixture);
  };
  const document = await resolveDocument(entry.input);
  const imports = [];
  for (const [ontologyIRI, fixture] of entry.imports) {
    imports.push({ ontologyIRI, ...(await resolveDocument(fixture)) });
  }
  const originalRdfXml = entry.originalRdfXml
    ? {
        document: await resolveDocument(entry.originalRdfXml),
        limits: entry.definition.originalRdfXml.limits,
      }
    : undefined;
  return { document, imports, originalRdfXml };
}

async function observeJs(request, directory, environment) {
  const requestPath = join(directory, "js-request.json");
  await publishComparisonJson(directory, "js-request.json", request);
  const resultPath = join(directory, "js-load.json");
  const worker = environment.comparisonMemory
    ? comparisonJsWorker(
        requestPath,
        resultPath,
        comparisonLoadSettings(environment.comparisonMemory).nodeHeapMiB,
        undefined,
        environment.jsRuntime,
      )
    : {
        file: processExecPath,
        args: [
          ...nodeHeapArguments(environment),
          jsWorker,
          requestPath,
          resultPath,
        ],
        options: { cwd: directory },
      };
  const process = await executeComparisonProcess(worker.file, worker.args, {
    ...worker.options,
    timeout: environment.timeoutMs ?? 120_000,
  });
  worker.guard?.check({ requireCompletion: process.exitCode === 0 });
  if (process.exitCode !== 0) {
    throw new Error(
      `JS worker failed (${process.exitCode}): ${process.stderr}`,
    );
  }
  return readCompletedComparisonFile({
    caseId: request.caseId,
    executionId: request.executionId,
    stage: "js-load",
    resultPath,
    stdout: process.stdout,
    maxResultBytes: environment.maxResultBytes ?? 128 * 1024 * 1024,
  });
}

function matchesExpectedLoadOutcomes(definition, js, native) {
  const expected = definition.expectedLoadRefusals;
  const jsLoad = js.load;
  const javaLoad = native.javaLoad;
  const requests = comparisonImportRequests(definition.imports, js, native);
  const { identity, diagnostic, statement, collisionIdentities } = expected.js;
  const details = jsLoad?.details;
  const resolvedMappedImports = requests.javascript;
  let matchesJsFailure;
  if (collisionIdentities) {
    matchesJsFailure =
      details?.reason === expected.js.reason &&
      Array.isArray(jsLoad.collisionIdentities) &&
      comparisonIdentity(
        jsLoad.collisionIdentities.map(comparisonIdentity).sort(),
      ) ===
        comparisonIdentity(
          collisionIdentities.map(comparisonIdentity).sort(),
        ) &&
      resolvedMappedImports;
  } else if (statement) {
    matchesJsFailure =
      details?.graph === statement.graph &&
      details.subject === statement.subject &&
      details.predicate === statement.predicate &&
      typeof details.object === "string" &&
      sha256(details.object) === statement.objectSha256 &&
      resolvedMappedImports;
  } else {
    matchesJsFailure =
      details?.resource === expected.js.resource &&
      details?.limit === expected.js.limit &&
      details?.observed > expected.js.limit &&
      js.importRequests?.length === 0;
  }
  const matchesJs = identity
    ? jsLoad?.status === "completed" &&
      jsLoad.identity?.ontologyIRI === identity.ontologyIRI &&
      jsLoad.identity.versionIRI === identity.versionIRI &&
      Number.isSafeInteger(jsLoad.axioms) &&
      jsLoad.axioms > 0 &&
      jsLoad.diagnostics?.some(
        ({ documentIRI, diagnostics }) =>
          documentIRI === definition.input.documentIRI &&
          diagnostics.some(
            ({ code, iri }) =>
              code === diagnostic.code && iri === diagnostic.iri,
          ),
      ) &&
      resolvedMappedImports
    : jsLoad?.status === "failed" &&
      jsLoad.phase === "load" &&
      jsLoad.category === expected.js.category &&
      matchesJsFailure;
  const { ontology } = javaLoad ?? {};
  const javaCompleted = expected.java.identity !== undefined;
  const matchesJava = javaCompleted
    ? javaLoad?.status === "completed" &&
      native.oracleVersion === expected.java.oracleVersion &&
      ontology?.identity &&
      comparisonIdentity(ontology.identity) ===
        comparisonIdentity(expected.java.identity) &&
      ontology.counts?.axioms === expected.java.axioms &&
      ontology.unparsedRdf?.length === 0 &&
      matchesOntologyClosure(ontology.closure, expected.java.closure)
    : javaLoad?.status === "failed" &&
      javaLoad.phase === "load" &&
      javaLoad.category === expected.java.category &&
      javaLoad.diagnosticCode === expected.java.diagnosticCode &&
      javaLoad.resource === expected.java.resource &&
      (!collisionIdentities ||
        (javaLoad.collisionIdentity &&
          collisionIdentities.some(
            ({ ontologyIRI, versionIRI }) =>
              javaLoad.collisionIdentity.ontologyIRI === ontologyIRI &&
              javaLoad.collisionIdentity.versionIRI === versionIRI,
          )));
  return (
    matchesJs &&
    matchesJava &&
    [
      "jdk.xml.entityExpansionLimit",
      "jdk.xml.totalEntitySizeLimit",
      "jdk.xml.maxGeneralEntitySizeLimit",
      "jdk.xml.maxParameterEntitySizeLimit",
    ].every((property) => native.xmlSettings?.[property] === null) &&
    native.xmlSettings?.["javax.xml.accessExternalDTD"] === "" &&
    native.xmlSettings?.["javax.xml.accessExternalSchema"] === "" &&
    native.structure?.status ===
      (javaCompleted ? "not-requested" : "blocked") &&
    [
      js.functional,
      js.functionalReload,
      js.documentModels,
      js.merge,
      js.rdfXmlWrite,
      js.rdfXmlReload,
      native.javaModel,
      native.documentComparisons,
      native.merge,
      native.javaRdfXmlRoundTrip,
      native.javaDefaultRdfXmlRoundTrip,
      native.functionalReparse,
      native.jsFunctionalRoundTrip,
      native.jsRdfXmlRoundTrip,
      native.closurePropagation,
    ].every((stage) => stage === undefined) &&
    requests.java
  );
}

function matchesExpectedJsRdfXmlWriteRefusal(js, native, expected) {
  const write = js.rdfXmlWrite;
  const cause = write?.causes?.[0];
  const statement = cause?.details;
  return (
    write?.status === "failed" &&
    write.phase === "save" &&
    write.category === "ONTOLOGY_STORAGE_FAILED" &&
    write.details?.reason === "ONTOLOGY_NOT_REPRESENTABLE" &&
    write.artifact === undefined &&
    write.prefix === undefined &&
    write.causes?.length === 1 &&
    cause?.category === "UNSUPPORTED_CONSTRUCT" &&
    statement?.graph === "" &&
    statement.subject === expected.subject &&
    statement.predicate === expected.predicate &&
    typeof statement.object === "string" &&
    sha256(statement.object) === expected.objectSha256 &&
    js.rdfXmlReload === undefined &&
    native.jsRdfXmlRoundTrip === undefined &&
    native.jsRdfXmlNativeReload === undefined
  );
}

function completedClosureStages(js, native, expectedJsRdfXmlWriteRefusal) {
  const jsWriterCompleted = expectedJsRdfXmlWriteRefusal
    ? matchesExpectedJsRdfXmlWriteRefusal(
        js,
        native,
        expectedJsRdfXmlWriteRefusal,
      )
    : js.rdfXmlWrite?.status === "completed" &&
      js.rdfXmlReload?.status === "completed";
  return (
    js.merge?.status === "completed" &&
    js.functionalReload?.status === "completed" &&
    native.merge?.status === "completed" &&
    jsWriterCompleted &&
    native.javaRdfXmlRoundTrip?.write?.status === "completed" &&
    native.javaRdfXmlRoundTrip?.reload?.status === "completed"
  );
}

function compareClosureStages(
  js,
  native,
  reconciledMembers = [],
  expectedJsRdfXmlWriteRefusal,
) {
  const javaRoundTrip = native.javaRdfXmlRoundTrip;
  const comparisons = native.documentComparisons ?? [];
  const verdicts = [
    native.closurePropagation?.status,
    javaRoundTrip?.comparison?.status,
    native.jsFunctionalRoundTrip?.status,
    ...(expectedJsRdfXmlWriteRefusal
      ? []
      : [
          native.jsRdfXmlRoundTrip?.status,
          native.jsRdfXmlNativeReload?.comparison?.status,
          native.jsRdfXmlNativeReload?.unparsedRdf?.length === 0
            ? "match"
            : "inconclusive",
        ]),
    ...comparisons.map(({ documentIRI, comparison }) =>
      reconciledMembers.includes(documentIRI) ? "match" : comparison.status,
    ),
  ];
  if (verdicts.includes("mismatch")) return "mismatch";
  const completed =
    completedClosureStages(js, native, expectedJsRdfXmlWriteRefusal) &&
    exactComparedDocuments(js.documentModels, comparisons) &&
    verdicts.every((verdict) => verdict === "match");
  return completed ? "match" : "inconclusive";
}

function matchesStrictFirstAttempts(attempts) {
  if (!Array.isArray(attempts) || attempts[0]?.parsingMode !== "strict") {
    return false;
  }
  return attempts[0].status === "completed"
    ? attempts.length === 1
    : attempts.length === 2 &&
        attempts[0].status === "failed" &&
        isRetryableStrictRefusal(attempts[0]) &&
        attempts[1]?.parsingMode === "compatible" &&
        attempts[1].status === "completed";
}

function comparisonSettings(definition, js, native) {
  const offline =
    js.networkRequests?.length === 0 &&
    (definition.transport
      ? js.networkBoundary === "owned-loopback" &&
        native.networkBoundary === "owned-loopback"
      : native.networkAttempts === 0);
  const matchedProfiles =
    js.effectiveSettings?.behaviorProfileId === definition.behaviorProfileId &&
    js.effectiveSettings?.parsingMode === definition.parsingMode &&
    js.effectiveSettings?.defaultBehaviorProfileId === normativeProfile;
  return { offline, matchedProfiles };
}

function documentSettings(definition, js, native) {
  const matchedDocument =
    js.effectiveSettings?.documentIRI === definition.input.documentIRI &&
    native.effectiveSettings?.documentIRI === definition.input.documentIRI &&
    js.effectiveSettings?.syntax === definition.input.syntax &&
    native.effectiveSettings?.syntax === definition.input.syntax &&
    (!definition.javaTurtle ||
      native.effectiveSettings?.format === "TurtleDocumentFormat");
  const matchedLoader = Object.entries(definition.jsLoaderOptions ?? {}).every(
    ([key, value]) => js.effectiveSettings?.[key] === value,
  );
  return { matchedDocument, matchedLoader };
}

/** Reconcile the independently observed settings and outcomes for the requested measurements. */
export function caseVerdict(definition, measurements, js, native, performance) {
  const { offline, matchedProfiles } = comparisonSettings(
    definition,
    js,
    native,
  );
  if (definition.syntaxCoverage?.pairing === "unsupported") {
    const observed =
      measurements.length === 1 &&
      measurements[0] === "behavior" &&
      definition.input.syntax === "obo" &&
      offline &&
      matchedProfiles &&
      js.effectiveSettings.syntax === definition.input.syntax &&
      js.effectiveSettings.documentIRI === definition.input.documentIRI &&
      js.load?.status === "failed" &&
      js.load.phase === "load" &&
      js.load.category === "UNPARSABLE_ONTOLOGY" &&
      Array.isArray(js.load.parserFailures) &&
      js.load.parserFailures.length > 0 &&
      native.effectiveSettings?.format === "OBODocumentFormat" &&
      native.effectiveSettings?.documentIRI === definition.input.documentIRI &&
      native.javaLoad?.status === "completed" &&
      Number.isSafeInteger(native.javaLoad.ontology?.counts?.axioms);
    return {
      status: observed ? "passed" : "incomplete",
      offline,
      measures: { behavior: observed ? "observed" : "unavailable" },
      inapplicable: { performance: definition.syntaxCoverage.reason },
    };
  }
  const behaviorField = Object.keys(normativeObservation).find(
    (field) => definition[field],
  );
  if (behaviorField) {
    const recipe = definition[behaviorField];
    const nativeRows = definition.transport
      ? typeof native.transportCapture === "string" &&
        sha256(native.transportCapture) === recipe.nativeCaptureSha256 &&
        normalizeTransportCapture(recipe.kind, native.transportCapture)
      : native[behaviorField];
    const expectedNormative = recipe.normative ?? recipe.normativeCopy;
    const observedNormative = js[normativeObservation[behaviorField]];
    const observedControls = js[`${behaviorField}Controls`];
    const matchedAdapter =
      !recipe.adapterControls ||
      (observedControls &&
        comparisonIdentity(observedControls) ===
          comparisonIdentity(recipe.adapterControls));
    const matchedExpected = Object.entries(recipe.expected ?? {}).every(
      ([key, value]) => js[behaviorField]?.[key] === value,
    );
    const matchesRecordedLiterals =
      behaviorField !== "literalConstruction" ||
      (Array.isArray(js.literalConstruction) &&
        comparisonIdentity(js.literalConstruction) === recipe.javaRowsSha256);
    const matchesRecordedRows =
      !recipe.javaRows ||
      (Array.isArray(js[behaviorField]) &&
        comparisonIdentity(js[behaviorField]) ===
          comparisonIdentity(recipe.javaRows));
    const recordedStorageBytes =
      behaviorField !== "storage" ||
      [js, native].every(
        ({ storageDocumentSha256 }) =>
          Array.isArray(storageDocumentSha256) &&
          storageDocumentSha256.length ===
            (recipe.kind === "target-reuse" ? 2 : 4) &&
          storageDocumentSha256.every((digest) =>
            /^[0-9a-f]{64}$/u.test(digest),
          ),
      );
    const matchedFailure =
      behaviorField !== "loadPublication" ||
      (native.loadPublicationFailure === recipe.javaFailure &&
        Array.isArray(js.loadPublicationFailures) &&
        comparisonIdentity(js.loadPublicationFailures) ===
          comparisonIdentity(recipe.jsFailures));
    const accepted =
      matchedProfiles &&
      offline &&
      js.load?.status === "completed" &&
      native.javaLoad?.status === "completed" &&
      matchedExpected &&
      matchedAdapter &&
      matchesRecordedLiterals &&
      matchesRecordedRows &&
      recordedStorageBytes &&
      js[behaviorField] &&
      nativeRows &&
      matchedFailure &&
      comparisonIdentity(js[behaviorField]) ===
        comparisonIdentity(nativeRows) &&
      (!expectedNormative ||
        (observedNormative &&
          comparisonIdentity(observedNormative) ===
            comparisonIdentity(expectedNormative)));
    return {
      measures: { behavior: accepted ? "observed" : "incomplete" },
      status: accepted ? "passed" : "failed",
      offline,
    };
  }
  if (definition.literal) {
    const { length, literalSha256 } = definition.literal;
    const normative = js.literal?.normative;
    const rendering = definition.scenario === "large-literal-rendering";
    const observedWork = rendering
      ? [js.literal, native.literal].every(
          (row) =>
            row?.lexicalLength === length &&
            row.renderedBytes === definition.literal.renderedBytes &&
            row.renderedSha256 === definition.literal.renderedSha256,
        ) &&
        normative?.phase === "normative-render" &&
        normative.details?.resource === "outputBytes" &&
        normative.details.limit === definition.literal.normativeOutputByteLimit
      : [js.literal, native.literal].every(
          (row) =>
            row?.documentBytes >= length &&
            /^[0-9a-f]{64}$/u.test(row.documentSha256) &&
            row.reloadedLength === length,
        ) &&
        normative?.phase === "normative-reload" &&
        normative.ontologyPresentBefore === false &&
        normative.ontologyPresentAfter === false;
    const accepted =
      matchedProfiles &&
      offline &&
      js.load?.status === "completed" &&
      native.javaLoad?.status === "completed" &&
      js.literal?.literalSha256 === literalSha256 &&
      native.literal?.literalSha256 === literalSha256 &&
      normative?.status === "failed" &&
      normative?.category === "RESOURCE_LIMIT_EXCEEDED" &&
      observedWork;
    return {
      measures: { behavior: accepted ? "observed" : "incomplete" },
      status: accepted ? "passed" : "failed",
      offline,
    };
  }
  const expectedLoad = definition.expectedLoadRefusals
    ? matchesExpectedLoadOutcomes(definition, js, native)
    : js.load?.status === "completed" &&
      native.javaLoad?.status === "completed";
  const { matchedDocument, matchedLoader } = documentSettings(
    definition,
    js,
    native,
  );
  const matchedLoadSequence =
    definition.scenario !== "strict-first" ||
    matchesStrictFirstAttempts(js.loadAttempts);
  const completedRequestedStages =
    definition.scenario !== "closure-roundtrip" ||
    (definition.expectedLoadRefusals && expectedLoad) ||
    completedClosureStages(js, native, definition.expectedJsRdfXmlWriteRefusal);
  const matchedWriter =
    !definition.javaRdfXml ||
    (native.javaRdfXmlRoundTrip?.addMissingTypes ===
      definition.javaRdfXml.addMissingTypes &&
      native.javaDefaultRdfXmlRoundTrip?.addMissingTypes === true &&
      recordedNativeRdfXmlRoundTrip(native.javaDefaultRdfXmlRoundTrip));
  const matchedRecordedIfcowl =
    !definition.expectedRecordedIfcowlMismatch ||
    matchesRecordedIfcowlMismatch(definition, js, native);
  const matchedImportClosure =
    !definition.requiredImportClosure ||
    matchesComparisonImportClosure(definition, js, native);
  const matchedClosureWitness =
    !definition.expectedClosure ||
    (matchesOntologyClosure(js.load?.closure, definition.expectedClosure) &&
      matchesOntologyClosure(
        native.javaLoad?.ontology?.closure,
        definition.expectedClosure,
      ) &&
      Array.isArray(js.load.diagnostics) &&
      js.load.diagnostics.length === definition.expectedClosure.length &&
      js.load.diagnostics.every(({ diagnostics }) =>
        diagnostics.every(({ code }) =>
          definition.allowedSourceDiagnostics.includes(code),
        ),
      ) &&
      [js.functionalReload, js.rdfXmlReload].every(
        (row) =>
          row?.parsingMode === "strict" &&
          row.importAttempts === 0 &&
          row.diagnostics?.length === 0,
      ) &&
      native.documentComparisons?.every(
        ({ unparsedRdf }) => unparsedRdf?.length === 0,
      ));
  const matchedOriginalRdfXml =
    !definition.originalRdfXml || matchesOriginalRdfXml(definition, js, native);
  const behavior =
    matchedProfiles &&
    matchedDocument &&
    matchedLoader &&
    matchedLoadSequence &&
    completedRequestedStages &&
    matchedWriter &&
    matchedRecordedIfcowl &&
    matchedImportClosure &&
    matchedClosureWitness &&
    matchedOriginalRdfXml &&
    (!definition.expectedScopedRules ||
      matchesScopedRules(
        definition.expectedScopedRules,
        js.load?.witnesses?.scopedRules,
      )) &&
    expectedLoad &&
    offline
      ? "observed"
      : "incomplete";
  const reconciledRuleIds =
    behavior === "observed" &&
    definition.expectedDifferences?.kind === "ifcowl-singleton-unions" &&
    (measurements.includes("structure") ||
      definition.expectedJsRdfXmlWriteRefusal)
      ? reconcileIfcowlSingletonUnions(definition, js, native)
      : null;
  const sourceStructure = reconciledRuleIds
    ? "reconciled"
    : definition.expectedDifferences && native.structure?.status === "match"
      ? "mismatch"
      : (native.structure?.status ?? "inconclusive");
  const inapplicable =
    behavior === "observed" && definition.expectedLoadRefusals
      ? { structure: definition.expectedLoadRefusals.dependentStageReason }
      : null;
  let structure = sourceStructure;
  if (inapplicable) structure = "not-applicable";
  else if (
    definition.compareMappedModels &&
    sourceStructure === "match" &&
    measurements.includes("structure")
  ) {
    const members = native.documentComparisons;
    const required = [
      ...new Set([
        definition.input.documentIRI,
        ...definition.imports.map((d) => d.documentIRI),
      ]),
    ].sort();
    if (
      !exactComparedDocuments(js.documentModels, members) ||
      comparisonIdentity(required) !==
        comparisonIdentity(members.map((d) => d.documentIRI).sort())
    )
      structure = "inconclusive";
    else if (members.some((d) => d.comparison?.status === "mismatch"))
      structure = "mismatch";
    else if (members.some((d) => d.comparison?.status !== "match"))
      structure = "inconclusive";
  } else if (definition.originalRdfXml && sourceStructure === "match") {
    structure = compareExpandedRdfXmlDocuments(definition, js, native);
  } else if (definition.scenario === "closure-roundtrip") {
    if (sourceStructure === "match") {
      structure = compareClosureStages(
        js,
        native,
        undefined,
        definition.expectedJsRdfXmlWriteRefusal,
      );
    }
    if (sourceStructure === "reconciled") {
      const stages = compareClosureStages(
        js,
        native,
        definition.expectedDifferences.memberDocumentIRIs,
        definition.expectedJsRdfXmlWriteRefusal,
      );
      structure = stages === "match" ? "reconciled" : stages;
    }
  }
  const accepted =
    behavior === "observed" &&
    (!definition.originalRdfXml || structure === "match") &&
    (!definition.expectedJsRdfXmlWriteRefusal ||
      structure === "match" ||
      structure === "reconciled") &&
    (!measurements.includes("structure") ||
      structure === "match" ||
      structure === "reconciled" ||
      structure === "not-applicable");
  return {
    measures: Object.fromEntries(
      measurements.map((measurement) => [
        measurement,
        {
          structure,
          behavior,
          performance: performance?.comparison.status ?? "incomplete",
        }[measurement],
      ]),
    ),
    status:
      accepted &&
      (!performance || performance.comparison.status === "qualified")
        ? "passed"
        : (performance?.comparison.status === "js-only" &&
              accepted &&
              performance.comparison.completedSamples) ||
            (performance?.comparison.status === "diagnostic-only" &&
              offline &&
              matchedProfiles &&
              matchedDocument &&
              matchedLoader &&
              (measurements.length === 1 ||
                (definition.scenario === "strict-first" && accepted)))
          ? "diagnostic-only"
          : structure === "mismatch"
            ? "failed"
            : "incomplete",
    offline,
    ...(inapplicable ? { inapplicable } : {}),
    ...(reconciledRuleIds ? { reconciledRuleIds } : {}),
  };
}

function equivalentLoadClosure(js, native) {
  const jsLoad = js.load;
  const javaLoad = native.javaLoad?.ontology;
  if (!jsLoad?.imports?.length && !javaLoad?.imports?.length) {
    return jsLoad?.closure?.length === 1 && javaLoad?.closure?.length === 1;
  }
  const comparisons = native.documentComparisons;
  return (
    exactComparedDocuments(js.documentModels, comparisons) &&
    jsLoad?.closure?.length === comparisons.length &&
    javaLoad?.closure?.length === comparisons.length &&
    comparisons.length > 1 &&
    comparisons.every(
      ({ comparison, unparsedRdf }) =>
        comparison.status === "match" && unparsedRdf?.length === 0,
    )
  );
}

function comparableLoadWork(definition, js, native) {
  return (
    definition.scenario === "direct-load" &&
    caseVerdict(definition, ["behavior"], js, native, null).measures
      .behavior === "observed" &&
    native.structure?.status === "match" &&
    native.networkAttempts === 0 &&
    native.javaLoad?.ontology?.unparsedRdf?.length === 0 &&
    js.networkRequests?.length === 0 &&
    equivalentLoadClosure(js, native)
  );
}

function summarizeLoadPerformance(
  definition,
  js,
  native,
  samples,
  protocol,
  identity,
  javaCaseId = identity.caseId,
  jsOnly = false,
) {
  const limits = Object.entries(definition.jsLoaderOptions ?? {}).filter(
    ([key]) => key === "maxInputBytes" || key === "maxExpandedXmlBytes",
  );
  if (
    limits.length &&
    ![...samples.js.cold, samples.js.warm].every(
      (sample) =>
        (sample?.kind === "worker-error" && sample.status === "failed") ||
        limits.every(
          ([name, value]) => sample?.documentLimits?.[name] === value,
        ),
    )
  ) {
    throw new Error(
      "JavaScript performance trials used different document limits",
    );
  }
  const sameOperation = comparableLoadWork(definition, js, native);
  return loadPerformanceReport({
    samples,
    sameOperation,
    protocol,
    identity,
    javaIdentity: { caseId: javaCaseId, executionId: identity.executionId },
    jsOnly,
    ...loadExpectations(js, native),
  });
}

function loadExpectations(js, native) {
  const nativeLoad = native.javaLoad?.ontology;
  return {
    expectedCounts: { js: js.load?.axioms, java: nativeLoad?.counts?.axioms },
    expectedRefusals: {
      js: js.load?.status === "failed" ? js.load.category : undefined,
      java:
        native.javaLoad?.status === "failed"
          ? native.javaLoad.category
          : undefined,
    },
  };
}

function summarizeSourcePerformance(
  definition,
  js,
  native,
  samples,
  protocol,
  identity,
  javaCaseId = identity.caseId,
) {
  const results = {};
  const sameOperation = comparableLoadWork(definition, js, native);
  let matches = true;
  let coldComplete = true;
  for (const [engine, { cold, warm }] of Object.entries(samples)) {
    const outcome = reportSourceLoadSummary(
      { cold, warm, protocol },
      definition,
      engine,
    );
    const expected =
      engine === "js"
        ? js.load?.axioms
        : native.javaLoad?.ontology?.counts?.axioms;
    const actualCaseId = engine === "js" ? identity.caseId : javaCaseId;
    if (
      [...cold, warm].some(
        (trial) =>
          trial?.caseId !== actualCaseId ||
          trial.executionId !== identity.executionId ||
          (trial.kind !== "worker-error" && trial.networkAttempts !== 0),
      )
    )
      throw Error("Source timing worker differs from the pinned offline case");
    if (
      engine === "js" &&
      protocol.jsTransport !== "auto" &&
      outcome.transport &&
      outcome.transport.root !== protocol.jsTransport
    )
      throw Error("Source timing worker used a different root transport");
    matches &&=
      outcome.complete &&
      outcome.outcome === "load" &&
      Number.isSafeInteger(expected) &&
      [...cold, warm].every(({ axioms }) => axioms === expected);
    coldComplete &&=
      Number.isSafeInteger(expected) &&
      cold.every(
        (sample) =>
          sample.status === "completed" &&
          sample.axioms === expected &&
          sample.networkAttempts === 0 &&
          hasMemoryCheckpoints(sample, ["before", "after"], engine),
      );
    results[engine] = outcome;
  }
  return {
    protocol,
    summary: results,
    comparison: {
      status:
        matches && sameOperation
          ? results.java
            ? "qualified"
            : "js-only"
          : "diagnostic-only",
      equivalentLoad: sameOperation,
      completedSamples: matches,
      coldComplete: sameOperation && coldComplete && Boolean(results.java),
      ...(matches && sameOperation && results.java
        ? { warmTimeRatio: results.js.warmNs / results.java.warmNs }
        : {}),
    },
  };
}

/** A launch receipt binds the private worker window to its original sample.
 * The scheduled writer alone retains readings. */
export function blockLaunchReceipt(sample) {
  const { caseId, executionId, sampleId, workerWindow, status } = sample;
  return {
    caseId,
    executionId,
    sampleId,
    workerWindow,
    status,
    sampleSha256: comparisonIdentity(sample),
  };
}

export function publicLoadSampler({
  directory,
  environment,
  java,
  jsRequest,
  nativeRequest,
  block = false,
}) {
  const { caseId, executionId } = jsRequest;
  const isolated = environment.isolatedLoad;
  assert.ok(
    block && environment.measurement && environment.comparisonMemory,
    "Public timing requires a comparison block",
  );
  return async (slot, retainJvm) => {
    const { engine, mode, sampleId: name, protocol: sampling } = slot;
    const memory = engine === "java" && environment.comparisonMemory;
    let observer, javaRequest;
    if (memory) {
      assert.equal(typeof retainJvm, "function");
      assert.equal(slot.caseId, caseId);
      observer = javaWorkerObservation(
        join(directory, name + "-request.json"),
        javaLoadExpected(
          slot,
          executionId,
          memory,
          java.identity.jdk,
          java.javaVmName,
        ),
      );
    }
    let subject = jsRequest;
    if (slot.variant) {
      const baseline =
        slot.variant === "A" ? environment.baselineSubject : undefined;
      subject = {
        ...jsRequest,
        ...(baseline
          ? {
              packageDirectory: baseline.packageDirectory,
              consumerDirectory: baseline.consumerDirectory,
            }
          : {}),
        sourceTransport: environment.balanced.transport,
      };
    } else if (slot.clock === "source-through-load") {
      subject = { ...jsRequest, sourceTransport: sampling.jsTransport };
    }
    const startedAtMs = Date.now();
    const performance = workerProtocol(slot, isolated);
    let result;
    try {
      let worker;
      if (engine === "js") {
        const path = join(directory, name + "-request.json");
        await publishComparisonJson(directory, name + "-request.json", {
          ...subject,
          performance,
        });
        worker = comparisonJsWorker(
          path,
          join(directory, name + "-unused.json"),
          comparisonLoadSettings(environment.comparisonMemory).nodeHeapMiB,
          performance,
          slot.variant === "A"
            ? environment.baselineSubject
            : environment.jsRuntime,
        );
      } else {
        javaRequest = {
          ...nativeRequest,
          performance,
          ...(observer && { javaObservation: true }),
        };
        worker = await java.performanceWorker(javaRequest, directory, name);
        if (observer) worker.onWorkerClose = observer.onWorkerClose;
      }
      result = await measureComparisonWorker(
        worker,
        {
          caseId,
          executionId,
          sampleId: name,
          materializeAxioms: isolated?.materializeAxioms,
        },
        mode,
        environment.timeoutMs ?? 120_000,
      );
    } catch (error) {
      if (error instanceof RuntimeResolutionError) throw error;
      result = {
        ...errorRecord(error),
        kind: "worker-error",
        caseId,
        executionId,
        sampleId: name,
        ...(error.checkpoints ? { checkpoints: error.checkpoints } : {}),
      };
    }
    if (environment.measurement) {
      result.workerWindow = { startedAtMs, finishedAtMs: Date.now() };
      // Evidence failures must escape the worker-error conversion. Never
      // include file verification in the observed process window.
      if (observer && result.status === "completed") {
        const bytes = await readFile(join(directory, name + "-request.json"));
        assert.ok(
          bytes.equals(ontologyRequestBytes(javaRequest)),
          "Changed JVM request",
        );
        const requestSha256 = sha256(bytes);
        let retained;
        const settings = await observer.take(async (pin) => {
          retained = { pin, requestSha256 };
          await publishComparisonJson(
            directory,
            name + "-jvm-pin.json",
            retained,
          );
        });
        retainJvm(
          retained,
          result.kind === "sample" && result.networkAttempts === 0
            ? settings
            : undefined,
        );
      }
      await publishComparisonJson(directory, name + "-observed.json", {
        ...blockLaunchReceipt(result),
        caseId,
        executionId,
        sampleId: name,
      });
    }
    return result;
  };
}

function workerProtocol({ protocol, mode, sampleId }, isolated) {
  return {
    ...protocol,
    mode,
    sampleId,
    ...(isolated && {
      loadOnly: true,
      materializeAxioms: isolated.materializeAxioms,
      allocationProfile: isolated.allocationProfile,
    }),
  };
}

const builtInObservation = (definition) =>
  [...Object.keys(normativeObservation), "literal"].find(
    (field) => definition[field],
  );

function caseRequests(
  entry,
  environment,
  oracle,
  measurements,
  executionId,
  documents,
) {
  const { caseId, definition, functionalWitnessLimit } = entry;
  const compareLoadedDocuments =
    (definition.originalRdfXml ||
      definition.compareMappedModels ||
      measurements.includes("performance")) &&
    definition.scenario === "direct-load";
  const compareStructure =
    !definition.expectedLoadRefusals &&
    (definition.scenario === "closure-roundtrip" ||
      Boolean(definition.expectedRecordedIfcowlMismatch) ||
      Boolean(definition.originalRdfXml) ||
      measurements.includes("structure") ||
      measurements.includes("performance"));
  if (
    measurements.includes("performance") &&
    !["direct-load", "strict-first"].includes(definition.scenario)
  ) {
    throw new Error(
      "Load performance requires a direct-load or strict-first scenario",
    );
  }
  const { originalRdfXml, ...input } = documents;
  const jsRequest = {
    caseId,
    executionId,
    ...input,
    input: entry.input.id,
    ...(definition.expectedScopedRules ? { observeScopedRules: true } : {}),
    compareStructure,
    ...(compareStructure && functionalWitnessLimit !== undefined
      ? { functionalWitnessLimit }
      : {}),
    ...(compareLoadedDocuments ? { compareLoadedDocuments } : {}),
    scenario: definition.scenario,
    packageDirectory: environment.packageDirectory,
    consumerDirectory: environment.consumerDirectory ?? null,
    behaviorProfileId: definition.behaviorProfileId,
    ...(environment.isolatedLoad
      ? { sourceTransport: environment.isolatedLoad.sourceTransport }
      : environment.sourceTiming &&
          environment.sourceTiming.jsTransport !== "auto"
        ? {
            sourceTransport:
              environment.sourceTiming.jsTransport === "lazy-stream"
                ? "stream"
                : "string",
          }
        : environment.balanced
          ? { sourceTransport: environment.balanced.transport }
          : {}),
    ...(definition.parsingMode ? { parsingMode: definition.parsingMode } : {}),
    ...(definition.jsLoaderOptions
      ? { loaderOptions: definition.jsLoaderOptions }
      : {}),
  };
  if (!oracle && environment.isolatedLoad?.engines.join() === "js")
    return { jsRequest };
  const nativeRequest = {
    schemaVersion: 1,
    caseId,
    executionId,
    ...(environment.sourceTiming ? { sourceTransport: "file-stream" } : {}),
    oracleVersion: oracle.version,
    ...(environment.campaignDirectory
      ? { captureUnpairedModel: environment.captureUnpairedModel === true }
      : {}),
    ...(oracle.kind === "pinned-source" ? { oracleVersionLine: true } : {}),
    ...input,
    ...(originalRdfXml ? { originalRdfXml } : {}),
    scenario: definition.scenario,
    compareStructure,
    ...(compareLoadedDocuments ? { compareLoadedDocuments } : {}),
    ...(definition.scenario === "closure-roundtrip" && compareStructure
      ? { propagateClosure: true }
      : {}),
    ...(definition.javaXml ? { javaXml: definition.javaXml } : {}),
    ...(definition.javaTurtle ? { javaTurtle: definition.javaTurtle } : {}),
    ...(definition.javaRdfXml ? { javaRdfXml: definition.javaRdfXml } : {}),
  };
  return { jsRequest, nativeRequest };
}

async function resolveCaseRequests(
  entry,
  environment,
  java,
  measurements,
  executionId,
) {
  const { definition } = entry;
  const operation = builtInObservation(definition);
  const documents = operation
    ? { [operation]: definition[operation] }
    : await resolvedDocuments(entry, environment, false);
  return caseRequests(
    entry,
    environment,
    java.identity,
    measurements,
    executionId,
    documents,
  );
}

async function nativeSemanticRequest(directory, nativeRequest, js) {
  const model = js.functional?.artifact;
  const functionalPath =
    model?.name === "js-model.ofn" ? join(directory, "js-model.ofn") : null;
  if (
    functionalPath &&
    !(await verifyPinnedFile(functionalPath, { id: "js-model", ...model }))
  ) {
    throw new Error("Completed Functional output is missing");
  }
  const checkedModel = async (row, name) => {
    if (row?.artifact?.name !== name) return null;
    const path = join(directory, name);
    if (!(await verifyPinnedFile(path, { id: name, ...row.artifact }))) {
      throw new Error(`Missing completed model: ${name}`);
    }
    return path;
  };
  const jsReloadPath = await checkedModel(
    js.rdfXmlReload?.functional,
    "js-rdfxml-reloaded.ofn",
  );
  const jsFunctionalReloadPath = await checkedModel(
    js.functionalReload?.functional,
    "js-functional-reloaded.ofn",
  );
  const sourceModels = [];
  for (const [index, document] of (js.documentModels ?? []).entries()) {
    const path = await checkedModel(document, `js-direct-${index}.ofn`);
    if (path) sourceModels.push({ path, documentIRI: document.documentIRI });
  }
  return {
    ...nativeRequest,
    functionalPath,
    jsRdfXmlPath: await checkedModel(js.rdfXmlWrite, "js-closure.rdf"),
    jsReloadPath,
    jsFunctionalReloadPath,
    sourceModels,
  };
}

async function observeCaseSemantics({
  definition,
  directory,
  environment,
  java,
  jsRequest,
  nativeRequest,
}) {
  let native;
  let nativeEvidence;
  let js;
  let jsEvidence;
  try {
    const observed = await observeJs(jsRequest, directory, environment);
    js = observed.result;
    if (
      js.effectiveSettings?.behaviorProfileId !==
        definition.behaviorProfileId ||
      js.effectiveSettings?.parsingMode !== definition.parsingMode ||
      js.effectiveSettings?.defaultBehaviorProfileId !== normativeProfile
    )
      throw new Error(
        "JS worker returned the wrong effective behavior profile or parsing mode",
      );
    jsEvidence = {
      name: "js-load.json",
      sha256: sha256(observed.bytes),
      byteLength: observed.bytes.length,
    };
  } catch (error) {
    if (error instanceof RuntimeResolutionError) throw error;
    js = { load: errorRecord(error) };
  }
  try {
    const observed = await java.run(
      await nativeSemanticRequest(directory, nativeRequest, js),
      directory,
    );
    native = observed.result;
    nativeEvidence = await publishComparisonFile(
      directory,
      "native-result.json",
      observed.bytes,
    );
    await rm(join(directory, "native-result.pending"));
    if (observed.stderr)
      await publishComparisonFile(
        directory,
        "native-stderr.log",
        observed.stderr,
      );
  } catch (error) {
    native = {
      structure: { status: "inconclusive" },
      javaLoad: errorRecord(error),
    };
  }
  return { js, native, jsEvidence, nativeEvidence };
}

async function verifyCaseInputs(input) {
  const { originalRdfXml } = input;
  const documents = [
    input.document,
    ...(input.imports ?? []),
    originalRdfXml?.document,
  ].filter(Boolean);
  const verifiedPaths = new Set();
  for (const document of documents) {
    if (!verifiedPaths.has(document.path)) {
      if (!(await verifyPinnedFile(document.path, document))) {
        throw new Error(`Comparison input disappeared: ${document.id}`);
      }
      verifiedPaths.add(document.path);
    }
  }
}

async function observeCase(
  entry,
  environment,
  directory,
  java,
  measurements,
  executionId,
) {
  const { caseId, definition } = entry;
  const { jsRequest, nativeRequest } = await resolveCaseRequests(
    entry,
    environment,
    java,
    measurements,
    executionId,
  );
  assert.ok(!environment.isolatedLoad, "Use the protected isolated controller");
  const { js, native, jsEvidence, nativeEvidence } = await observeCaseSemantics(
    {
      definition,
      directory,
      environment,
      java,
      jsRequest,
      nativeRequest,
    },
  );
  await verifyCaseInputs(nativeRequest);
  return {
    caseId,
    ...caseVerdict(definition, measurements, js, native),
    js: {
      load: js.load.status,
      evidence: jsEvidence ?? null,
      ...(js.load.status === "failed" ? { failure: js.load } : {}),
    },
    java: {
      load: native.javaLoad?.status ?? "unknown",
      evidence: nativeEvidence ?? null,
      ...(native.javaLoad?.status === "failed"
        ? { failure: native.javaLoad }
        : {}),
    },
  };
}

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
async function optionalEvidence(path) {
  try {
    return await readJson(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

async function verifySemanticArtifacts(
  directory,
  js,
  native,
  measurements,
  functionalWitnessLimit,
) {
  const expectedWitnessLimit =
    js.load.status === "completed" &&
    (measurements.includes("structure") || measurements.includes("performance"))
      ? functionalWitnessLimit
      : undefined;
  assertFunctionalWitnessObservation(
    js.functional,
    expectedWitnessLimit,
    native.structure?.status === "match",
  );
  await verifyWorkerArtifacts(directory, js, native);
}

function frozenSnapshot(value) {
  function freeze(item) {
    if (item && typeof item === "object") {
      for (const child of Object.values(item)) freeze(child);
      Object.freeze(item);
    }
    return item;
  }
  return freeze(structuredClone(value));
}

async function timedAttempt(entry, directory, attempt, environment) {
  const { caseId, definition } = entry;
  const recorded = await readJson(join(dirname(directory), "attempt.json"));
  const { schemaVersion, executionId, required, ...inputs } = recorded;
  if (
    schemaVersion !== 2 ||
    comparisonIdentity(recorded) !== comparisonIdentity(attempt) ||
    comparisonIdentity(inputs) !== executionId ||
    !Array.isArray(required) ||
    required.filter((id) => id === caseId).length !== 1 ||
    !inputs.measurements.includes("performance") ||
    inputs.protocols.isolatedLoad ||
    environment.isolatedLoad ||
    inputs.protocols.worker !== 4 ||
    inputs.oracle.version !== oracleVersion ||
    inputs.oracle.kind === "pinned-source" ||
    inputs.oracle.lockSha256 !== sha256(await readFile(oracleLockPath)) ||
    comparisonIdentity(inputs.protocols.sourceThroughLoad ?? null) !==
      comparisonIdentity(environment.sourceTiming ?? null) ||
    comparisonIdentity(inputs.protocols.balanced ?? null) !==
      comparisonIdentity(environment.balanced ?? null) ||
    inputs.protocols.captureUnpairedModel !==
      (environment.campaignDirectory
        ? environment.captureUnpairedModel === true
        : undefined) ||
    !["direct-load", "strict-first"].includes(definition.scenario) ||
    comparisonIdentity(definition) !== caseId ||
    comparisonIdentity(await readJson(join(directory, "case.json"))) !==
      comparisonIdentity({ caseId, ...definition })
  )
    throw Error("Timed case differs from the admitted attempt");
  return recorded;
}

// Private receipts and paths stay with the controller. No sampled worker or
// subject state is retained between semantic preparation and a timed launch.
export async function prepareTimedCase(
  entry,
  environment,
  directory,
  java,
  attempt,
) {
  const recorded = await timedAttempt(entry, directory, attempt, environment);
  const { executionId, measurements, oracle } = recorded;
  const { caseId, definition } = entry;
  if (comparisonIdentity(oracle) !== comparisonIdentity(java.identity))
    throw Error("Timed case requires the admitted comparison oracle");
  const requests = await resolveCaseRequests(
    entry,
    environment,
    java,
    measurements,
    executionId,
  );
  const { js, native, jsEvidence, nativeEvidence } = await observeCaseSemantics(
    {
      definition,
      directory,
      environment,
      java,
      ...requests,
    },
  );
  const pins = {
    js: jsEvidence ?? null,
    native: nativeEvidence ?? null,
    requestsSha256: comparisonIdentity(requests),
  };
  if (!jsEvidence || !nativeEvidence || !native.oracleVersion)
    return frozenSnapshot({
      status: "interrupted",
      caseId,
      executionId,
      pins,
      jsFailure: js.load?.status === "failed" ? js.load : null,
      javaFailure:
        native.javaLoad?.status === "failed" ? native.javaLoad : null,
    });
  return replayTimedCase(entry, directory, recorded, pins, environment);
}

export async function replayTimedCase(...args) {
  return (await replayTimedEvidence(...args)).observation;
}

async function replayTimedEvidence(
  entry,
  directory,
  attempt,
  pins,
  environment,
) {
  const recorded = await timedAttempt(entry, directory, attempt, environment);
  const { executionId, measurements, oracle } = recorded;
  const { caseId, definition, functionalWitnessLimit } = entry;
  const request = await readJson(join(directory, "js-request.json"));
  const javaRequest = await readJson(join(directory, "native-request.json"));
  const { document, imports } = request;
  const { originalRdfXml } = javaRequest;
  const withoutPath = ({ path, ...identity }) => identity;
  if (
    comparisonIdentity(withoutPath(document)) !==
      comparisonIdentity(definition.input) ||
    comparisonIdentity(imports.map(withoutPath)) !==
      comparisonIdentity(definition.imports) ||
    (definition.originalRdfXml
      ? comparisonIdentity(withoutPath(originalRdfXml.document)) !==
          comparisonIdentity(definition.originalRdfXml.document) ||
        comparisonIdentity(originalRdfXml.limits) !==
          comparisonIdentity(definition.originalRdfXml.limits)
      : originalRdfXml !== undefined)
  )
    throw Error("Timed case input differs from the declared documents");
  const requests = caseRequests(
    entry,
    environment,
    oracle,
    measurements,
    executionId,
    {
      document,
      imports,
      originalRdfXml,
    },
  );
  if (
    comparisonIdentity(requests) !== pins.requestsSha256 ||
    comparisonIdentity(request) !== comparisonIdentity(requests.jsRequest)
  )
    throw Error("Timed case request differs from the selected workload");
  const js = await readEvidence(
    directory,
    pins.js,
    "js-load.json",
    caseId,
    executionId,
  );
  const expectedNative = await nativeSemanticRequest(
    directory,
    requests.nativeRequest,
    js,
  );
  if (comparisonIdentity(javaRequest) !== comparisonIdentity(expectedNative))
    throw Error("Timed case request differs from the selected workload");
  await verifyCaseInputs(requests.nativeRequest);
  const native = await readEvidence(
    directory,
    pins.native,
    "native-result.json",
    caseId,
    executionId,
  );
  if (!matchesNativeVersion(native.oracleVersion, oracle))
    throw Error("Timed case used a different oracle");
  await verifySemanticArtifacts(
    directory,
    js,
    native,
    measurements,
    functionalWitnessLimit,
  );
  const { offline, matchedProfiles } = comparisonSettings(
    definition,
    js,
    native,
  );
  const { matchedDocument, matchedLoader } = documentSettings(
    definition,
    js,
    native,
  );
  const expectations = loadExpectations(js, native);
  if (
    !offline ||
    !matchedProfiles ||
    !matchedDocument ||
    !matchedLoader ||
    native.effectiveSettings.strict !== false ||
    native.effectiveSettings.loadAnnotationAxioms !== true ||
    native.effectiveSettings.missingImports !== "THROW_EXCEPTION" ||
    [js.load, native.javaLoad].some((load, index) => {
      const count =
        index === 0
          ? expectations.expectedCounts.js
          : expectations.expectedCounts.java;
      return load?.status === "completed"
        ? !Number.isSafeInteger(count) || count < 0
        : !(
            load?.status === "failed" &&
            load.phase === "load" &&
            typeof load.category === "string" &&
            load.category
          );
    }) ||
    (native.structure?.status === "match" &&
      (js.functional?.status !== "completed" || !expectedNative.functionalPath))
  )
    throw Error("Incomplete or inconsistent timed case observation");
  const verdict = caseVerdict(
    definition,
    ["behavior", "structure"],
    js,
    native,
    null,
  );
  const refused =
    js.load.status === "failed" || native.javaLoad.status === "failed";
  const observation = frozenSnapshot({
    caseId,
    executionId,
    status: refused ? "refused" : verdict.status,
    sameOperation: comparableLoadWork(definition, js, native),
    ...expectations,
    verdict,
    pins,
    semanticSha256: comparisonIdentity({
      executionId,
      caseId,
      js: pins.js,
      native: pins.native,
      verdict,
    }),
    admissionSha256: comparisonIdentity(recorded),
    ...requests,
  });
  return { observation, js, native };
}

function balancedLoadView({
  options,
  performance,
  definition,
  caseId,
  executionId,
  js,
  native,
  candidate,
  verifiedSamples,
}) {
  const blockPlan = options.balanced.plan;
  const blockSamples = performance.balanced?.samples;
  if (!Array.isArray(blockSamples))
    throw Error("No balanced samples were retained");
  const slots = new Map(
    balancedParticipants(blockPlan).map((slot) => [slot.sampleId, slot]),
  );
  for (const sample of blockSamples) {
    const slot = slots.get(sample.sampleId);
    const axioms =
      slot?.engine === "java"
        ? native.javaLoad?.ontology?.counts?.axioms
        : js.load?.axioms;
    if (
      !slot ||
      sample.caseId !== caseId ||
      sample.executionId !== executionId ||
      (sample.status === "completed" &&
        (!Number.isSafeInteger(axioms) || sample.axioms !== axioms))
    )
      throw Error(
        "Balanced worker differs from its pinned case and completed load",
      );
    const { engine } = slot;
    if (blockPlan.metric === "sourceToLoadNanos") {
      const trial = readSourceLoadTrial(sample, definition, engine, {
        sampleId: slot.sampleId,
        count: blockPlan.repetitions,
      });
      if (
        trial &&
        engine === "js" &&
        (trial.transport.root !== options.balanced.transport ||
          trial.transport.imports.some(
            ({ transport }) => transport !== options.balanced.transport,
          ))
      )
        throw Error("Balanced worker used a different timed source transport");
    } else if (
      engine === "js" &&
      sample.kind !== "worker-error" &&
      sample.sourceTransport !== options.balanced.transport
    ) {
      throw Error(
        "Balanced worker used a different manager-load input transport",
      );
    }
    verifiedSamples?.set(caseId + "/" + sample.sampleId, sample);
  }
  return {
    caseId,
    mode: blockPlan.mode,
    analysis: analyzeBalancedLoads(blockPlan, blockSamples, {
      sameInstalledSubject:
        blockPlan.kind === "js-js" &&
        (!options.balanced.baseline ||
          (options.balanced.baseline.contentSha256 ===
            candidate.contentSha256 &&
            options.balanced.baseline.dependencyGraphSha256 ===
              candidate.dependencyGraphSha256)),
    }),
  };
}

/** Private, read-only adapter for an already drained and reopened block.
 * Local comparison labels have their historical scope. They never convey
 * campaign qualification, permission to confirm a pilot or host assurance.
 * Call before releasing the private handoff. No historical report is written. */
export function readLegacyBlockView(
  paths,
  retained,
  previousPaths,
  verifiedWorkers,
) {
  // A direct handoff cannot establish independent host evidence.
  return replayBlockView(
    paths,
    retained,
    previousPaths,
    undefined,
    verifiedWorkers,
  );
}

async function replayBlockView(
  paths,
  retained,
  previousPaths = [],
  host,
  verifiedWorkers,
) {
  const { blockAdmission } =
    await import("../performance/block-observation.mjs");
  const { readBlock } = await import("../performance/block-reader.mjs");
  const { checkLaunchReceipts } =
    await import("../performance/block-owner.mjs");
  const { blockHeaders } = await import("../performance/records.mjs");
  const {
    output,
    start,
    attempt,
    block,
    samples,
    pins,
    entries,
    environment,
    manifestSha256,
    attachments,
  } = retained;
  const { protocols, candidate, measurements } = attempt;
  const { plan, cases, dispatch } = block;
  const [header] = blockHeaders(plan, cases, dispatch);
  const launch = { ...protocols.measurement };
  assert.ok(launch.toolchain, "Missing comparison toolchain");
  delete launch.toolchain;
  assert.deepEqual(launch, start, "Changed private measurement plan");
  assert.deepEqual(plan.comparisonMemory, start.comparisonMemory);
  if (plan.comparisonMemory) {
    const { envelope, limits } = plan.comparisonMemory;
    assert.deepEqual(start.envelope, envelope);
    assert.deepEqual(protocols.envelope ?? null, envelope);
    assert.deepEqual(start.requestedMemory, {
      jobMiB: limits.windowsJobMiB,
      nodeHeapMiB: limits.nodeHeapMiB,
      javaHeapMiB: limits.javaHeapMiB,
    });
    assert.equal(protocols.windowsJobMemoryMiB, limits.windowsJobMiB);
    assert.equal(protocols.nodeHeapMiB, limits.nodeHeapMiB);
    assert.equal(protocols.javaHeapMiB, limits.javaHeapMiB ?? undefined);
  }
  assert.ok(
    Array.isArray(samples) !== Array.isArray(attachments),
    "Expected one private handoff",
  );
  assert.equal(dispatch.launch, comparisonIdentity(start));
  const launches = [];
  for (const { caseId, sampleId } of start.roster) {
    assert.match(caseId, /^[0-9a-f]{64}$/u);
    assert.match(sampleId, /^[a-z0-9-]+$/u);
    launches.push(
      await readJson(join(output, caseId, sampleId + "-observed.json")),
    );
  }
  const replay = await readBlock(paths, previousPaths, {
    output,
    javaEvidence: retained.javaEvidence,
    originals: samples,
    attachments,
    launches,
  });
  assert.deepEqual(replay.run, header.run, "Wrong comparison dispatch");
  assert.deepEqual(replay.plan, header.plan);
  assert.deepEqual(protocols.performance, plan.performanceProtocol);
  assert.deepEqual(
    protocols.sourceThroughLoad ?? null,
    plan.sourceTiming ?? null,
  );
  assert.deepEqual(protocols.balanced?.plan ?? null, plan.balanced ?? null);
  assert.equal(
    protocols.jsPerformanceOnly === true,
    plan.engine === "javascript",
  );
  assert.deepEqual(
    attempt.required,
    replay.cases.map((row) => row.caseId),
  );
  assert.equal(entries.length, replay.cases.length);
  assert.equal(pins.length, entries.length);
  await checkLaunchReceipts(
    output,
    { start, attempt },
    replay.ordered,
    blockLaunchReceipt,
  );

  // collect matched the entire native stream, reserve and affinity to this
  // seal. readBlock checked each completed Java request, PID, effective heap
  // and collector against its private pin and the corresponding public row.
  const admission = host?.original.observations[1];
  const budget = recordedPeakBudget(
    plan.comparisonMemory,
    retained.requestedEnvelope,
  );
  const { envelope } = start;
  const machine = replay.run.environment;
  const matchedHost =
    budget &&
    start.protectedJob === true &&
    start.platform === "win32" &&
    start.measurementScope === "manager-and-source-through-load" &&
    plan.engine === "mixed" &&
    plan.sourceTiming?.clock === "source-through-load" &&
    machine.clock === plan.sourceTiming.clock &&
    machine.sampler === "peak-working-set" &&
    machine.jobMiB === envelope.windowsJobMiB &&
    machine.heapMiB === envelope.nodeHeapMiB &&
    replay.receipt.reserve === "passed" &&
    host?.sha256 === replay.receipt.telemetry &&
    admission?.budgetMiB === envelope.windowsJobMiB &&
    admission.processor.appliedMask === machine.affinity &&
    replay.control.status === "pass" &&
    replay.issues.length === 0;
  if (matchedHost)
    assert.deepEqual(retained.javaEvidence.jdk, attempt.oracle.jdk);

  const views = [];
  for (const [i, row] of replay.cases.entries()) {
    const {
      caseId,
      executionId,
      definition,
      javaOwner,
      samples,
      sourceSamples,
      balanced,
    } = row;
    assert.equal(entries[i].caseId, caseId);
    assert.ok(jsonEquals(entries[i].definition, definition));
    const { observation, js, native } = await replayTimedEvidence(
      entries[i],
      join(output, caseId),
      attempt,
      pins[i],
      environment,
    );
    assert.equal(observation.executionId, executionId);
    assert.equal(
      observation.semanticSha256,
      row.semantic,
      "Changed model evidence",
    );
    assert.equal(
      blockAdmission(
        observation,
        dispatch.launch,
        plan.packages,
        manifestSha256,
      ),
      row.admission,
      "Changed admission",
    );
    const identity = { caseId, executionId };
    const manager = summarizeLoadPerformance(
      definition,
      js,
      native,
      samples,
      plan.performanceProtocol,
      identity,
      javaOwner,
      plan.engine === "javascript",
    );
    // The historical report captures the live process host. A replay must
    // attribute neither that host nor a shared Java reading to this case.
    const performance = {
      summary: manager.summary,
      comparison: manager.comparison,
      protocol: plan.performanceProtocol,
      boundary: manager.boundary,
      ...(definition.scenario === "strict-first" && {
        boundary: "strict-then-compatible-load",
        nativeBoundary: manager.boundary,
      }),
      ...(sourceSamples && {
        sourceThroughLoad: summarizeSourcePerformance(
          definition,
          js,
          native,
          sourceSamples,
          plan.sourceTiming,
          identity,
          javaOwner,
        ),
      }),
    };
    views.push({
      ...identity,
      ...(plan.comparisonMemory && {
        budget: peakWorkingSetVerdict({
          js: sourceSamples?.js,
          java: sourceSamples?.java,
          comparable:
            matchedHost &&
            performance.sourceThroughLoad?.comparison.coldComplete,
          budget,
          envelope,
        }),
      }),
      ...(javaOwner && { javaOwner }),
      performance,
      verdict: caseVerdict(definition, measurements, js, native, performance),
      ...(balanced && {
        balanced: balancedLoadView({
          options: protocols,
          performance: { balanced: { samples: balanced } },
          definition,
          ...identity,
          js,
          native,
          candidate,
        }),
      }),
      eligible: false,
    });
  }
  // The protected owner matched this seal to the native stream and the
  // launch receipts to replay.ordered. Direct handoffs have no host proof.
  // Balanced completion verifies its own pilot/confirmation disposition.
  let measurement;
  if (host && !plan.balanced) {
    assert.equal(host.sha256, replay.receipt.telemetry);
    measurement = assessCampaignMeasurement({
      executionId: attempt.executionId,
      plan: protocols.measurement,
      seal: host,
      samples: replay.ordered,
      pairedWork:
        replay.control.status === "pass" &&
        replay.issues.length === 0 &&
        views.every(
          ({ verdict, performance }) =>
            verdict.status === "passed" &&
            performance.comparison.status === "qualified",
        ),
    });
    // The local view needs aggregate diagnostics, not the native processor record.
    delete measurement.processor;
  }
  verifiedWorkers?.(replay.ordered);
  return frozenSnapshot({
    run: replay.run,
    receipt: replay.receipt,
    attachments: replay.attachments,
    control: replay.control,
    issues: replay.issues,
    cases: views,
    ...(measurement && { measurement }),
    eligible: false,
  });
}

function workerReceiptMatches(receipt, sample) {
  return (
    receipt.caseId === sample.caseId &&
    receipt.executionId === sample.executionId &&
    receipt.sampleId === sample.sampleId &&
    receipt.status === sample.status &&
    receipt.sampleSha256 === comparisonIdentity(sample) &&
    (!Object.hasOwn(receipt, "sample") ||
      comparisonIdentity(receipt.sample) === receipt.sampleSha256) &&
    comparisonIdentity(receipt.workerWindow) ===
      comparisonIdentity(sample.workerWindow)
  );
}

async function verifyNativeSampleReceipt(directory, sample, required) {
  const file = join(directory, sample.sampleId + "-observed.json");
  let receipt;
  try {
    receipt = await readJson(file);
  } catch (error) {
    if (!required && error.code === "ENOENT") return;
    throw error;
  }
  if (
    !receipt ||
    typeof receipt !== "object" ||
    Array.isArray(receipt) ||
    !workerReceiptMatches(receipt, sample)
  )
    throw Error("Native sample differs from its original worker receipt");
}
async function nativeHostObservations(directory) {
  const raw = await readFile(
    join(directory, "host-observations.jsonl"),
    "utf8",
  ).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return "";
  });
  // An interrupted process can leave an unterminated last record.
  return raw
    .split(/\r?\n/u)
    .slice(0, -1)
    .map((line) => JSON.parse(line));
}

// Hosted archives retain verdicts and pins. Detailed worker data stays in the attempt.
function publicCorpusRow({
  input,
  caseId,
  status,
  measures,
  inapplicable,
  reconciledRuleIds,
  receipt,
  artifacts,
}) {
  return {
    input,
    caseId,
    status,
    ...(measures ? { measures } : {}),
    ...(inapplicable ? { inapplicable } : {}),
    ...(reconciledRuleIds ? { reconciledRuleIds } : {}),
    ...(receipt ? { receipt } : {}),
    ...(artifacts ? { artifacts } : {}),
  };
}

/** Authenticate the outer row against the complete case under the same presentation as the writer. */
export function assertPublishedComparisonRow(row, complete, publicReceipts) {
  if (
    comparisonIdentity(row) !==
    comparisonIdentity(publicReceipts ? publicCorpusRow(complete) : complete)
  )
    throw Error("Published comparison row differs from its case receipt");
}

/** Bind installed qualification to the original tarball and actual module bytes. */
export async function captureInstalledIdentity(
  candidateDirectory,
  consumerDirectory,
  admissions,
  measurementCache,
) {
  const candidate = await readJson(
    join(candidateDirectory, "candidate-manifest.json"),
  );
  const basename = candidate.tarball.fileName;
  if (!/^[A-Za-z0-9_.-]+\.tgz$/u.test(basename))
    throw new Error("Invalid candidate tarball name");
  const tarballPath = resolve(candidateDirectory, basename);
  const tarball = await readFile(tarballPath);
  const tarballSha256 = sha256(tarball);
  const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
  if (tarballSha256 !== candidate.tarball.sha256)
    throw new Error("Candidate tarball digest mismatch");
  const controls =
    admissions && (await readConsumerControls(consumerDirectory));
  const dependencyLock =
    controls?.resolved ??
    (await readFile(join(consumerDirectory, "package-lock.json")));
  if (candidate.tarball.integrity && candidate.tarball.integrity !== integrity)
    throw new Error(
      "Installed consumer integrity differs from the candidate tarball",
    );
  const dependencyGraphSha256 = installedDependencyGraphIdentity(
    JSON.parse(dependencyLock),
    {
      consumerDirectory,
      tarballPath,
      tarballSha256,
      integrity,
    },
  );
  // Keep the original normalized lock as evidence. Private run bindings
  // additionally authenticate the installed bytes before any timing starts.
  let contentSha256;
  if (admissions) {
    const prior = admissions.get(consumerDirectory);
    if (prior) {
      if (
        prior.tarballSha256 !== tarballSha256 ||
        prior.controlDigest !== controls.digest
      )
        throw Error("Installed content changed in consumer controls");
      contentSha256 = await prior.verify();
    } else {
      const admission = await admitInstalledCandidate(
        consumerDirectory,
        controls,
        tarballPath,
        candidate.package,
        measurementCache,
      );
      admissions.set(consumerDirectory, { ...admission, tarballSha256 });
      contentSha256 = admission.installed;
    }
  } else contentSha256 = await installedContentDigest(consumerDirectory);
  return {
    mode: "INSTALLED_CANDIDATE",
    candidate,
    tarballSha256,
    integrity,
    dependencyGraphSha256,
    importMapSha256: sha256(
      await readFile(
        new URL(
          "../../test/consumers/browser/import-map/reference-import-map.json",
          import.meta.url,
        ),
      ),
    ),
    contentSha256,
  };
}

async function observeComparisonSubject(options, measurementCache) {
  if (options.campaignDirectory) {
    const observed = await campaignSubject(
      options,
      repository,
      (root, consumer) =>
        captureInstalledIdentity(
          root,
          consumer,
          options.admissions,
          options.privateCache,
        ),
      false,
    );
    if (observed.source) {
      const source = await captureSourceIdentity(options.packageDirectory);
      return {
        ...source,
        sourceCommit: options.campaignRevision,
        dependencyGraphSha256: observed.dependencyGraphSha256,
        sourceLockSha256: observed.lockSha256,
        runtimeContentSha256: observed.runtimeContentSha256,
      };
    }
    options.consumerDirectory = observed.consumerDirectory;
    options.packageDirectory = observed.packageDirectory;
    return { ...observed.identity, sourceCommit: options.campaignRevision };
  }
  const directory = join(options.outputDirectory, "consumer");
  if (options.candidateDirectory)
    return captureInstalledIdentity(
      options.candidateDirectory,
      directory,
      options.admissions,
      measurementCache,
    );
  if (options.registryMetadata) {
    const identity = verifyRegistryInstallation({
      directory,
      dependencyName: "owlapi",
      metadata: options.registryMetadata,
    });
    return {
      ...identity,
      lockSha256: sha256(await readFile(join(directory, "package-lock.json"))),
      contentSha256: await installedContentDigest(directory),
    };
  }
  return captureSourceIdentity(options.packageDirectory);
}

async function installComparisonSubject(options, measurementCache) {
  if (options.campaignDirectory && options.candidateDirectory) {
    const installed = await campaignSubject(
      options,
      repository,
      captureInstalledIdentity,
      true,
    );
    options.consumerDirectory = installed.consumerDirectory;
    options.packageDirectory = installed.packageDirectory;
  } else if (options.registryMetadata) {
    const directory = join(options.outputDirectory, "consumer");
    installRegistryConsumer({ directory, metadata: options.registryMetadata });
    options.consumerDirectory = directory;
    options.packageDirectory = join(directory, "node_modules", "owlapi");
  } else if (options.candidateDirectory) {
    const installed = await installCandidate(
      options.candidateDirectory,
      options.outputDirectory,
      {
        consumerLock: options.consumerLock,
        offline: options.offline,
        measurement: Boolean(options.admissions),
        measurementCache,
      },
    );
    options.packageDirectory = installed.packageDirectory;
    options.consumerDirectory = installed.consumerDirectory;
  }
}

const originalMemory = Symbol("original grouped memory options");

// Both entry points use the same subject owner and the command's lock.
async function runComparisonBatch(request, environment, directory) {
  ({ request, environment } = structuredClone({ request, environment }));
  const { batchSuiteCommand } = await import("../performance/cli.mjs");
  return batchSuiteCommand(request, environment, {
    directory,
    javascript: { source: "comparison" },
    owners: { benchmarkEnvironment, captureInstalledIdentity },
  });
}

function benchmarkEnvironment(environment, measure = false) {
  const options = {
    ...environment,
    admissions: measure ? new Map() : undefined,
    packageDirectory: environment.packageDirectory ?? repository,
  };
  return {
    ...options,
    async benchmarkSubject(install = false) {
      if (install) await installComparisonSubject(options);
      const candidate = await observeComparisonSubject(options);
      return {
        packageDirectory: options.packageDirectory,
        consumerDirectory: options.consumerDirectory,
        identity: {
          candidate,
          harnessSha256: await captureHarnessIdentity(),
          ...(options.campaignBinding
            ? { reportCampaign: options.campaignBinding }
            : {}),
        },
      };
    },
  };
}

async function readEvidence(directory, pin, name, caseId, executionId) {
  if (
    pin?.name !== name ||
    !Number.isSafeInteger(pin.byteLength) ||
    pin.byteLength < 1 ||
    pin.byteLength > 128 * 1024 * 1024 ||
    !/^[0-9a-f]{64}$/u.test(pin.sha256)
  ) {
    throw new Error(`Missing verification evidence: ${name}`);
  }
  const path = join(directory, name);
  if (!(await verifyPinnedFile(path, { id: name, ...pin }))) {
    throw new Error(`Missing comparison file: ${name}`);
  }
  const bytes = await readFile(path);
  if (bytes.length !== pin.byteLength || sha256(bytes) !== pin.sha256) {
    throw new Error(`Comparison receipt changed while reading: ${name}`);
  }
  const value = JSON.parse(bytes.toString("utf8"));
  if (
    value.caseId !== caseId ||
    value.executionId !== executionId ||
    value.schemaVersion !== 1
  ) {
    throw new Error(
      `Comparison file belongs to a different case or execution: ${name}`,
    );
  }
  return value;
}

async function verifyWorkerArtifacts(directory, js, native) {
  const outputs = [
    js.functional,
    ...(js.documentModels ?? []),
    js.rdfXmlWrite,
    js.rdfXmlReload?.functional,
    js.functionalReload?.functional,
    native.javaModel,
    native.javaRdfXmlRoundTrip?.write,
    native.javaDefaultRdfXmlRoundTrip?.write,
    native.loadPublicationFixture,
  ];
  for (const output of outputs) {
    if (!output || (output.status !== "completed" && !output.prefix)) continue;
    const pin = output.artifact ?? output.prefix;
    if (
      !pin ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/u.test(pin.name) ||
      !Number.isSafeInteger(pin.byteLength) ||
      pin.byteLength < 0 ||
      !/^[0-9a-f]{64}$/u.test(pin.sha256) ||
      !(await verifyPinnedFile(join(directory, pin.name), {
        id: pin.name,
        ...pin,
      }))
    ) {
      throw new Error(
        "A registered worker artifact is missing or unverifiable",
      );
    }
  }
}

async function verifiedLoadSamples(
  performance,
  group,
  directory,
  executionId,
  protocol,
) {
  if (!group) {
    if (performance.javaBaseline)
      throw new Error("Unexpected shared Java load series");
    return performance.samples;
  }
  const reference = performance.javaBaseline;
  if (
    reference?.caseId !== group.caseId ||
    comparisonIdentity(Object.keys(performance.samples ?? {})) !==
      comparisonIdentity(["js"])
  ) {
    throw new Error(
      "Performance receipt references the wrong Java load series",
    );
  }
  if (group.reference) {
    if (comparisonIdentity(reference) !== comparisonIdentity(group.reference))
      throw new Error("Java load series digest differs between configurations");
  } else {
    const raw = await readEvidence(
      join(directory, group.caseId),
      reference.artifact,
      "java-performance.json",
      group.caseId,
      executionId,
    );
    if (
      raw.nativeLoadKey !== group.key ||
      comparisonIdentity(raw.protocol) !== comparisonIdentity(protocol) ||
      !Array.isArray(raw.samples?.cold) ||
      raw.samples.cold.length !== protocol.coldSamples ||
      ![...raw.samples.cold, raw.samples.warm].every(
        (v, i) =>
          v?.caseId === group.caseId &&
          v.executionId === executionId &&
          v.sampleId ===
            (i === protocol.coldSamples ? "java-warm-0" : `java-cold-${i}`),
      )
    ) {
      throw new Error(
        "Java load series has the wrong inputs, sampling protocol or trial identities",
      );
    }
    group.reference = reference;
    group.samples = raw.samples;
    group.source = raw.sourceThroughLoad;
  }
  return { js: performance.samples.js, java: group.samples };
}

/** Interrupted native recovery needs the frozen selection, even without a host seal. */
async function verifyLaunchSelection(
  entries,
  options,
  { protocols, candidate },
) {
  const directory = options.outputDirectory;
  const plan = protocols.measurement;
  const selection = await verifyMeasurementStart(
    directory,
    options.expectedMeasurement,
  );
  const roster = measurementRoster(entries, options);
  if (
    (options.envelope?.name === "javaRdfLoad" &&
      (comparisonIdentity(protocols.performance ?? null) !==
        comparisonIdentity(selection.requestedProtocol) ||
        comparisonIdentity(protocols.sourceThroughLoad ?? null) !==
          comparisonIdentity(selection.sourceTiming) ||
        comparisonIdentity({ ...selection, toolchain: plan.toolchain }) !==
          comparisonIdentity(plan))) ||
    comparisonIdentity(plan.comparisonMemory ?? null) !==
      comparisonIdentity(selection.comparisonMemory ?? null) ||
    plan.launchId !== selection.launchId ||
    plan.reservedHost !== selection.reservedHost ||
    plan.backgroundCpuLimit !== selection.backgroundCpuLimit ||
    plan.backgroundCpuProtocol !== selection.backgroundCpuProtocol ||
    plan.pilotTimingEligible !== selection.pilotTimingEligible ||
    comparisonIdentity(plan.requestedMemory) !==
      comparisonIdentity(selection.requestedMemory) ||
    comparisonIdentity(plan.roster) !== comparisonIdentity(roster) ||
    plan.packed !== (candidate.mode === "INSTALLED_CANDIDATE") ||
    comparisonIdentity(plan.toolchain) !==
      comparisonIdentity(
        campaignToolchain(repository, options.campaignRevision, plan.packed),
      )
  )
    throw Error("Measurement roster, selected package or toolchain changed");
}

/** Admit completed Java workers from a campaign even if other cases never produced a result. */
async function verifyNativeObservations(entries, measurements, options) {
  const directory = options.outputDirectory,
    attempt = await readJson(join(directory, "attempt.json"));
  const {
    candidate,
    oracle,
    node,
    protocols,
    attemptId,
    harnessSha256,
    executionId,
  } = attempt;
  assertMeasurementEnvelope(protocols, options.envelope ?? null);
  if (options.envelope?.name === "javaRdfLoad")
    await verifyLaunchSelection(entries, options, attempt);
  if (
    !protocols.reportCampaign ||
    attempt.schemaVersion !== 2 ||
    comparisonIdentity({
      candidate,
      oracle,
      node,
      protocols,
      attemptId,
      harnessSha256,
      measurements,
    }) !== executionId ||
    comparisonIdentity(attempt.required) !==
      comparisonIdentity(entries.map((e) => e.caseId)) ||
    harnessSha256 !== (await captureHarnessIdentity())
  ) {
    throw new Error("Native observation attempt, scope or method changed");
  }
  const released = await admitReleasedClasspath(options),
    { jdk } = comparisonJavaTools(options, directory);
  if (
    oracle.lockSha256 !== released.identity.lockSha256 ||
    comparisonIdentity(oracle.jars) !==
      comparisonIdentity(released.identity.jars) ||
    comparisonIdentity(oracle.jdk) !== comparisonIdentity(jdk.identity)
  ) {
    throw new Error(
      "Native observation has a different released oracle or JDK",
    );
  }
  const observations = [];
  const report = await optionalEvidence(join(directory, "report.json"));
  if (
    report &&
    (report.action !== "run" ||
      report.executionId !== executionId ||
      !Array.isArray(report.cases) ||
      comparisonIdentity(report.cases.map(({ caseId }) => caseId)) !==
        comparisonIdentity(attempt.required) ||
      report.cases.some(({ receipt }) => !receipt))
  )
    throw Error("Native observations refer to a different completed attempt");
  for (const entry of entries) {
    const { caseId, definition } = entry,
      where = join(directory, caseId),
      file = join(where, "native-result.json");
    const present = await lstat(file).catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return null;
    });
    if (!present) continue;
    if (!present.isFile())
      throw Error("Native observation must be a completed regular file");
    const original = await readJson(join(where, "case.json"));
    if (
      comparisonIdentity(original) !==
      comparisonIdentity({ caseId, ...definition })
    )
      throw Error("Native observation case differs from selected pins");
    await resolvedDocuments(entry, options, false);
    const request = await readJson(join(where, "native-request.json")),
      bytes = await readFile(file),
      native = JSON.parse(bytes);
    const withoutPath = ({ path, ...identity }) => identity;
    if (
      request.caseId !== caseId ||
      request.executionId !== executionId ||
      native.caseId !== caseId ||
      native.executionId !== executionId ||
      comparisonIdentity(withoutPath(request.document)) !==
        comparisonIdentity(definition.input) ||
      comparisonIdentity(request.imports.map(withoutPath)) !==
        comparisonIdentity(definition.imports) ||
      !matchesNativeVersion(native.oracleVersion, oracle) ||
      native.networkAttempts !== 0 ||
      native.effectiveSettings?.documentIRI !== definition.input.documentIRI ||
      native.effectiveSettings?.syntax !== definition.input.syntax ||
      !["completed", "failed"].includes(native.javaLoad?.status)
    )
      throw Error("Native worker identity, load or input mismatch");
    if (
      native.javaLoad.status === "completed" &&
      !Number.isSafeInteger(native.javaLoad.ontology?.counts.axioms)
    )
      throw Error("Incomplete native model counts");
    const pin = {
      name: "native-result.json",
      byteLength: bytes.length,
      sha256: sha256(bytes),
    };
    const row = report?.cases.find((result) => result.caseId === caseId);
    const full = row?.receipt
      ? await readEvidence(
          where,
          row.receipt,
          "result.json",
          caseId,
          executionId,
        )
      : await optionalEvidence(join(where, "result.json"));
    if (
      full &&
      (full.executionId !== executionId ||
        full.caseId !== caseId ||
        (full.java?.evidence
          ? comparisonIdentity(full.java.evidence) !== comparisonIdentity(pin)
          : full.status !== "failed"))
    )
      throw Error("Native result disagrees with completed case");
    const observation = { input: definition.input.id, caseId, native: pin };
    const nativeFile = join(where, "java-performance.json");
    const seriesBytes = await readFile(nativeFile).catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return null;
    });
    if (seriesBytes) {
      const seriesPin = {
        name: "java-performance.json",
        byteLength: seriesBytes.length,
        sha256: sha256(seriesBytes),
      };
      if (full?.performance) {
        const owner = await readEvidence(
          where,
          full.performance,
          "performance.json",
          caseId,
          executionId,
        );
        if (
          owner.javaBaseline?.caseId !== caseId ||
          comparisonIdentity(owner.javaBaseline.artifact) !==
            comparisonIdentity(seriesPin)
        )
          throw Error("Native series differs from its completed case pin");
      }
      const series = JSON.parse(seriesBytes),
        group = options.javaLoadSeries?.get(caseId),
        protocol = protocols.performance;
      if (
        !group ||
        group.caseId !== caseId ||
        group.key !== series.nativeLoadKey ||
        series.caseId !== caseId ||
        series.executionId !== executionId ||
        comparisonIdentity(protocol) !== comparisonIdentity(series.protocol) ||
        series.samples?.cold?.length !== protocol.coldSamples
      )
        throw Error("Native sampling basis mismatch");
      for (const [i, t] of [
        ...series.samples.cold,
        series.samples.warm,
      ].entries()) {
        const warm = i === protocol.coldSamples,
          field = t.status === "completed" ? "wallNanos" : "refusalNanos";
        const valid =
          t.kind === "worker-error"
            ? t.status === "failed"
            : t.status === native.javaLoad.status &&
              t.networkAttempts === 0 &&
              t[field]?.length === (warm ? protocol.repetitions : 1) &&
              t[field].every((n) => Number.isSafeInteger(n) && n > 0) &&
              (t.status === "completed"
                ? t.axioms === native.javaLoad.ontology.counts.axioms
                : t.category === native.javaLoad.category) &&
              (warm || hasMemoryCheckpoints(t, ["before", "after"], "java"));
        if (
          t.caseId !== caseId ||
          t.executionId !== executionId ||
          t.sampleId !== (warm ? "java-warm-0" : "java-cold-" + i) ||
          !valid
        )
          throw Error(
            "Native trial differs from its independently identified load",
          );
        await verifyNativeSampleReceipt(
          where,
          t,
          Boolean(protocols.measurement),
        );
      }
      if (protocols.sourceThroughLoad) {
        const source = series.sourceThroughLoad;
        if (
          comparisonIdentity(source?.protocol ?? null) !==
          comparisonIdentity(protocols.sourceThroughLoad)
        )
          throw Error("Native source clock differs from its original protocol");
        reportSourceLoadSummary(
          { ...source.samples, protocol: source.protocol },
          definition,
          "java",
        );
        for (const sample of [...source.samples.cold, source.samples.warm]) {
          if (
            sample.caseId !== caseId ||
            sample.executionId !== executionId ||
            (sample.kind !== "worker-error" &&
              (sample.networkAttempts !== 0 ||
                sample.status !== native.javaLoad.status ||
                (sample.status === "completed"
                  ? sample.axioms !== native.javaLoad.ontology.counts.axioms
                  : sample.category !== native.javaLoad.category)))
          )
            throw Error(
              "Native source sample differs from its originating verified load",
            );
          await verifyNativeSampleReceipt(where, sample, true);
        }
      }
      observation.series = seriesPin;
    }
    observations.push(observation);
  }
  if (!observations.length)
    throw Error("The attempt has no complete verified native observation");
  return {
    schemaVersion: 1,
    action: "verify-native",
    executionId,
    observations,
  };
}

/** Verify original artifacts against the requested roster and trusted subject. */
async function verifyComparison(entries, measurements, options) {
  const directory = options.outputDirectory;
  const attempt = await readJson(join(directory, "attempt.json"));
  const report = await optionalEvidence(join(directory, "report.json"));
  const expectedCandidate = await observeComparisonSubject(options);
  const {
    candidate,
    oracle,
    node,
    protocols,
    executionId,
    attemptId,
    harnessSha256,
  } = attempt;
  const expectedIds = entries.map(({ caseId }) => caseId);
  assertMeasurementEnvelope(protocols, options.envelope ?? null);
  const plan = protocols?.measurement;
  const verifiedSamples = new Map();
  const equivalent = new Set();
  const memory = {};
  let balanced;
  let seal;
  if (plan) {
    await verifyLaunchSelection(entries, options, attempt);
    const observations = await nativeHostObservations(directory);
    seal = await optionalEvidence(join(directory, "measurement-host.json"));
    if (!seal && !report)
      seal = sealMeasurementHost(
        executionId,
        plan,
        observations,
        "interrupted",
      );
    if (
      !seal ||
      comparisonIdentity(observations) !==
        comparisonIdentity(seal.original?.observations)
    )
      throw Error("Native host observations differ from the sealed originals");
    checkPilotHost(options, plan.toolchain, observations);
    if (report && report.measurementHostSha256 !== seal.sha256)
      throw Error("The comparison report refers to different host evidence");
  }
  if (options.balanced) await balancedBaseline(options, expectedCandidate);
  const { identity: expectedOracle } = await admitReleasedClasspath(options);
  const recordedOracle = Object.fromEntries(
    Object.keys(expectedOracle).map((key) => [key, oracle?.[key] ?? null]),
  );
  if (
    attempt.schemaVersion !== 2 ||
    (report &&
      (report.schemaVersion !== 2 ||
        report.action !== "run" ||
        executionId !== report.executionId)) ||
    executionId !==
      comparisonIdentity({
        candidate,
        oracle,
        node,
        protocols,
        attemptId,
        harnessSha256,
        measurements,
      }) ||
    harnessSha256 !== (await captureHarnessIdentity()) ||
    comparisonIdentity(recordedOracle) !== comparisonIdentity(expectedOracle) ||
    comparisonIdentity(candidate) !== comparisonIdentity(expectedCandidate) ||
    comparisonIdentity(attempt.measurements) !==
      comparisonIdentity(measurements) ||
    (options.campaignBinding &&
      (comparisonIdentity(protocols.reportCampaign) !==
        comparisonIdentity(options.campaignBinding) ||
        protocols.captureUnpairedModel !==
          (options.captureUnpairedModel === true))) ||
    Boolean(protocols.publicReceipts) !== Boolean(options.publicReceipts) ||
    Boolean(protocols.jsPerformanceOnly) !==
      Boolean(options.jsPerformanceOnly) ||
    protocols.javaLoadSeries !==
      (options.javaLoadSeries?.size ? "per-native-input" : undefined) ||
    comparisonIdentity(protocols.isolatedLoad ?? null) !==
      comparisonIdentity(options.isolatedLoad ?? null) ||
    comparisonIdentity(protocols.balanced ?? null) !==
      comparisonIdentity(options.balanced ?? null) ||
    comparisonIdentity(protocols.envelope ?? null) !==
      comparisonIdentity(options.envelope ?? null) ||
    comparisonIdentity(protocols.sourceThroughLoad ?? null) !==
      comparisonIdentity(options.sourceTiming ?? null) ||
    comparisonIdentity(protocols.performance ?? null) !==
      comparisonIdentity(
        measurements.includes("performance") || options.isolatedLoad
          ? options.performanceProtocol
          : null,
      ) ||
    comparisonIdentity(attempt.required) !== comparisonIdentity(expectedIds) ||
    (report &&
      (!Array.isArray(report.cases) || report.cases.length !== entries.length))
  ) {
    throw new Error(
      "Comparison report has the wrong subject, protocol or required case roster",
    );
  }
  if (!report) {
    if (!plan) throw Error("The comparison report is absent");
    return {
      schemaVersion: 2,
      action: "verify",
      executionId,
      status: "incomplete",
      cases: [],
      measurement: await verifyMeasuredWorkers(
        directory,
        executionId,
        plan,
        seal,
        verifiedSamples,
        false,
      ),
    };
  }
  const byId = new Map(
    report.cases.map((receipt) => [receipt.caseId, receipt]),
  );
  if (byId.size !== entries.length)
    throw new Error("Duplicate comparison receipt");
  const cases = [];
  for (const { caseId, definition, input, functionalWitnessLimit } of entries) {
    try {
      const row = byId.get(caseId);
      if (!row || row.input !== input.id)
        throw new Error("Required case is absent");
      const caseDirectory = join(directory, caseId);
      const original = await readJson(join(caseDirectory, "case.json"));
      if (
        comparisonIdentity(original) !==
        comparisonIdentity({ caseId, ...definition })
      ) {
        throw new Error("Comparison case configuration changed");
      }
      const receipt = await readEvidence(
        caseDirectory,
        row.receipt,
        "result.json",
        caseId,
        executionId,
      );
      const {
        schemaVersion: version,
        executionId: origin,
        ...caseResult
      } = receipt;
      const fromReceipt = {
        input: input.id,
        ...caseResult,
        receipt: row.receipt,
      };
      if (version !== 1 || origin !== executionId)
        throw Error("Unexpected comparison receipt identity");
      assertPublishedComparisonRow(row, fromReceipt, options.publicReceipts);
      if (options.isolatedLoad) {
        const raw = await readEvidence(
          caseDirectory,
          receipt.evidence,
          "load-only.json",
          caseId,
          executionId,
        );
        const expectedProtocol = {
          ...options.isolatedLoad,
          coldSamples: options.performanceProtocol.coldSamples,
        };
        if (
          comparisonIdentity(raw.protocol) !==
          comparisonIdentity(expectedProtocol)
        )
          throw new Error("Isolated load settings changed");
        const rebuilt = isolatedLoadReport(raw.samples, expectedProtocol, {
          caseId,
          executionId,
        });
        const expectedProfiles = expectedProtocol.allocationProfile
          ? raw.samples.js.cold.flatMap((s, i) =>
              s.status === "completed"
                ? [`js-cold-${i}-load.heapprofile`, `js-cold-${i}.heapprofile`]
                : [],
            )
          : [];
        if (
          comparisonIdentity(raw.profiles.map((pin) => pin.name)) !==
          comparisonIdentity(expectedProfiles)
        )
          throw new Error("Allocation profile roster changed");
        if (expectedProtocol.allocationProfile) {
          const live = raw.samples.js.cold
            .filter((sample) => sample.status === "completed")
            .map((sample) => sample.allocationProfile);
          if (
            comparisonIdentity(live) !==
            comparisonIdentity(raw.profiles.filter((_, i) => i % 2 === 0))
          )
            throw new Error(
              "Live allocation profile differs from its worker receipt",
            );
        }
        for (const pin of raw.profiles)
          if (!(await verifyPinnedFile(join(caseDirectory, pin.name), pin)))
            throw new Error("Allocation profile changed");
        for (const [key, value] of Object.entries(rebuilt)) {
          if (comparisonIdentity(value) !== comparisonIdentity(receipt[key]))
            throw new Error(
              "Isolated load receipt disagrees with worker evidence",
            );
        }
        const published = {
          input: input.id,
          caseId,
          ...rebuilt,
          evidence: receipt.evidence,
          receipt: row.receipt,
        };
        assertPublishedComparisonRow(row, published, options.publicReceipts);
        cases.push({ input: input.id, caseId, ...rebuilt });
        continue;
      }
      const js = await readEvidence(
        caseDirectory,
        receipt.js?.evidence,
        "js-load.json",
        caseId,
        executionId,
      );
      const native = await readEvidence(
        caseDirectory,
        receipt.java?.evidence,
        "native-result.json",
        caseId,
        executionId,
      );
      for (const [summary, load] of [
        [receipt.js, js.load],
        [receipt.java, native.javaLoad],
      ]) {
        if (
          !load ||
          summary.load !== load.status ||
          (load.status === "failed"
            ? !summary.failure ||
              comparisonIdentity(summary.failure) !== comparisonIdentity(load)
            : summary.failure !== undefined)
        )
          throw Error(
            "Engine load summary differs from its worker observation",
          );
      }
      await verifySemanticArtifacts(
        caseDirectory,
        js,
        native,
        measurements,
        functionalWitnessLimit,
      );
      const performance = measurements.includes("performance")
        ? await readEvidence(
            caseDirectory,
            receipt.performance,
            "performance.json",
            caseId,
            executionId,
          )
        : null;
      if (performance) {
        const group = options.javaLoadSeries?.get(caseId);
        const samples = await verifiedLoadSamples(
          performance,
          group,
          directory,
          executionId,
          options.performanceProtocol,
        );
        const rebuilt = summarizeLoadPerformance(
          definition,
          js,
          native,
          samples,
          options.performanceProtocol,
          { caseId, executionId },
          group?.caseId,
          options.jsPerformanceOnly,
        );
        if (
          comparisonIdentity(performance.protocol) !==
            comparisonIdentity(options.performanceProtocol) ||
          comparisonIdentity(performance.summary) !==
            comparisonIdentity(rebuilt.summary) ||
          comparisonIdentity(performance.comparison) !==
            comparisonIdentity(rebuilt.comparison)
        ) {
          throw new Error(
            "Performance comparison disagrees with the requested protocol and retained samples",
          );
        }
        if (plan) {
          for (const { cold, warm } of Object.values(samples)) {
            for (const sample of [...cold, warm]) {
              const key = sample.caseId + "/" + sample.sampleId;
              if (!verifiedSamples.has(key)) verifiedSamples.set(key, sample);
            }
          }
          if (rebuilt.comparison.status === "qualified") equivalent.add(caseId);
        }
        if (options.sourceTiming) {
          const outer = performance.sourceThroughLoad;
          if (
            comparisonIdentity(outer?.protocol ?? null) !==
              comparisonIdentity(options.sourceTiming) ||
            (group &&
              (comparisonIdentity(outer.javaBaseline) !==
                comparisonIdentity(performance.javaBaseline) ||
                comparisonIdentity(group.source?.protocol ?? null) !==
                  comparisonIdentity(options.sourceTiming)))
          )
            throw Error(
              "A source-through-load result requires its original native clock",
            );
          const outerSamples = group
            ? { js: outer.samples.js, java: group.source.samples }
            : outer.samples;
          const sourceReport = summarizeSourcePerformance(
            definition,
            js,
            native,
            outerSamples,
            options.sourceTiming,
            { caseId, executionId },
            group?.caseId,
          );
          if (
            comparisonIdentity(outer.summary) !==
              comparisonIdentity(sourceReport.summary) ||
            comparisonIdentity(outer.comparison) !==
              comparisonIdentity(sourceReport.comparison)
          )
            throw Error(
              "Source-through-load comparison differs from its original samples",
            );
          const admission = seal?.original.observations.find(
            ({ kind }) => kind === "admission",
          );
          memory[caseId] = peakWorkingSetVerdict({
            js: outerSamples.js,
            java: outerSamples.java,
            comparable:
              Boolean(options.envelopeName) &&
              options.envelopeName === options.envelope?.name &&
              sourceReport.comparison.coldComplete &&
              plan?.protectedJob &&
              admitsFixedReserve(
                options.envelope,
                seal?.original.observations,
              ) &&
              admission?.budgetMiB === options.envelope?.windowsJobMiB &&
              admission?.processor?.classification === "performance-only" &&
              declaresPerformanceAffinity(admission.processor),
            budget: options.comparisonBudget,
            envelope: options.envelope,
          });
          for (const { cold, warm } of Object.values(outerSamples))
            for (const sample of [...cold, warm])
              verifiedSamples.set(
                sample.caseId + "/" + sample.sampleId,
                sample,
              );
        } else if (performance.sourceThroughLoad !== undefined) {
          throw Error("Unexpected source-through-load series");
        }
        if (options.balanced) {
          balanced = balancedLoadView({
            options,
            performance,
            definition,
            caseId,
            executionId,
            js,
            native,
            candidate,
            verifiedSamples,
          });
        } else if (performance.balanced !== undefined) {
          throw Error("Unexpected balanced worker series");
        }
      }
      const verdict = caseVerdict(
        definition,
        measurements,
        js,
        native,
        performance,
      );
      const published = {
        status: receipt.status,
        offline: receipt.offline,
        measures: receipt.measures,
        ...(receipt.inapplicable ? { inapplicable: receipt.inapplicable } : {}),
        ...(receipt.reconciledRuleIds
          ? { reconciledRuleIds: receipt.reconciledRuleIds }
          : {}),
      };
      if (
        receipt.executionId !== executionId ||
        !matchesNativeVersion(native.oracleVersion, oracle) ||
        comparisonIdentity(verdict) !== comparisonIdentity(published)
      ) {
        throw new Error("Comparison receipt disagrees with worker evidence");
      }
      cases.push({ input: input.id, caseId, ...verdict });
    } catch (error) {
      cases.push({ input: input.id, caseId, ...errorRecord(error) });
    }
  }
  const measurement = plan
    ? await verifyMeasuredWorkers(
        directory,
        executionId,
        plan,
        seal,
        verifiedSamples,
        equivalent.size === expectedIds.length &&
          cases.every(({ status }) => status === "passed"),
      )
    : null;
  return {
    schemaVersion: 2,
    action: "verify",
    executionId,
    cases,
    ...(measurement ? { measurement } : {}),
    ...(options.sourceTiming ? { peakWorkingSet: memory } : {}),
    ...(balanced
      ? {
          balanced: {
            ...balanced,
            status:
              measurement?.status === "timing-review"
                ? balanced.analysis.status
                : "diagnostic",
            timePosition: ontologyTimePosition(
              options.balanced.plan,
              balanced.analysis,
              measurement?.status === "timing-review",
            ),
          },
        }
      : {}),
  };
}

async function verifyMeasuredWorkers(
  directory,
  executionId,
  plan,
  seal,
  verifiedSamples,
  pairedWork,
) {
  const samples = [];
  for (const { caseId, sampleId } of plan.roster) {
    const receipt = await optionalEvidence(
      join(directory, caseId, sampleId + "-observed.json"),
    );
    const sample = verifiedSamples.get(caseId + "/" + sampleId);
    if (receipt) {
      if (
        receipt.caseId !== caseId ||
        receipt.sampleId !== sampleId ||
        (receipt.sample &&
          comparisonIdentity(receipt.sample) !== receipt.sampleSha256) ||
        (sample &&
          (receipt.sampleSha256 !== comparisonIdentity(sample) ||
            receipt.status !== sample.status ||
            comparisonIdentity(receipt.workerWindow) !==
              comparisonIdentity(sample.workerWindow)))
      )
        throw Error("Measurement receipt differs from its verified worker");
      samples.push(receipt);
    } else if (sample) {
      throw Error("A verified sample is missing its original worker window");
    }
  }
  return assessCampaignMeasurement({
    executionId,
    plan,
    seal,
    samples,
    pairedWork,
  });
}

/** Preserve the historical oracle and authenticate the selected package independently. */
async function executePinnedSourceComparison(request, options, entries) {
  const { action } = request;
  const scenario = entries[0].definition.scenario;
  const isProfile = scenario === "canonical-vowl-dl";
  const available = entries[0].definition.measurements ?? [
    "behavior",
    "structure",
  ];
  const directory = options.outputDirectory;
  const workerDirectory = join(directory, "pinned-source-observations");
  const measurements = [...new Set(request.measurements ?? available)].sort();
  if (
    !["run", "verify"].includes(action) ||
    !measurements.length ||
    measurements.some((value) => !available.includes(value))
  ) {
    throw new Error(
      "Select supported measurements for the pinned-source suite",
    );
  }
  const sourceCheckoutPath = referenceCheckout(options);
  const referenceDistributionPath = referenceDistribution(options);
  const observeReference = async () =>
    (
      await admitPinnedSourceClasspath(sourceCheckoutPath, {
        referenceDistributionPath,
      })
    ).identity;
  const reference = await observeReference();
  const { jdk, selection, executeProcess } = comparisonJavaTools(
    options,
    directory,
  );
  let { consumerDirectory, packageDirectory } = options;
  if (action === "run") {
    await mkdir(directory);
    if (options.candidateDirectory) {
      ({ consumerDirectory, packageDirectory } = await installCandidate(
        options.candidateDirectory,
        directory,
        { consumerLock: options.consumerLock, offline: options.offline },
      ));
    }
  } else if (options.candidateDirectory) {
    consumerDirectory = join(directory, "consumer");
  }
  const observeCandidate = () =>
    options.candidateDirectory
      ? captureInstalledIdentity(options.candidateDirectory, consumerDirectory)
      : captureSourceIdentity(packageDirectory);
  const candidate = await observeCandidate();
  const harnessSha256 = await captureHarnessIdentity();
  const input = {
    schemaVersion: 1,
    scenario,
    candidate,
    harnessSha256,
    reference,
    jdk: jdk.identity,
    node: process.version,
    required: entries.map(({ caseId }) => caseId),
    measurements,
    ...(options.publicReceipts ? { publicReceipts: true } : {}),
  };
  const executionId = comparisonIdentity(input);
  if (action === "run") {
    await publishComparisonJson(directory, "pinned-source-attempt.json", input);
    if (isProfile) {
      await mkdir(workerDirectory);
      const publicApi = await loadPublicApi({
        packageDirectory,
        consumerDirectory,
        includeProfiles: true,
      });
      const observation = await runCanonicalVowlProfileContract({
        javaRoot: sourceCheckoutPath,
        java: jdk.javaPath,
        javac: jdk.javacPath,
        javaSelection: selection,
        javaBuildCacheDirectory: options.javaBuildCacheDirectory,
        publicApi,
      });
      await publishComparisonJson(workerDirectory, "report.json", observation);
    } else {
      await runWriterConfigurationContract({
        outputDirectory: workerDirectory,
        sourceCheckoutPath,
        referenceDistributionPath,
        javaBuildCacheDirectory: options.javaBuildCacheDirectory,
        executeProcess,
        packageDirectory,
        consumerDirectory,
      });
    }
    if (
      comparisonIdentity(await observeCandidate()) !==
        comparisonIdentity(candidate) ||
      (await captureHarnessIdentity()) !== harnessSha256 ||
      comparisonIdentity(await observeReference()) !==
        comparisonIdentity(reference)
    ) {
      throw new Error(
        "Candidate or pinned source reference changed during execution",
      );
    }
  } else if (
    comparisonIdentity(
      await readJson(join(directory, "pinned-source-attempt.json")),
    ) !== executionId
  ) {
    throw new Error(
      "Pinned source attempt does not match the selected subject and cases",
    );
  }
  const evidence = isProfile
    ? await verifyProfileStages(workerDirectory, entries)
    : await verifyWriterStages(workerDirectory, entries, measurements);
  const report = {
    schemaVersion: 2,
    action: "run",
    executionId,
    ...evidence,
    ...(options.publicReceipts
      ? { cases: evidence.cases.map(publicCorpusRow) }
      : {}),
  };
  if (action === "run") {
    await publishComparisonJson(directory, "report.json", report);
  } else if (
    comparisonIdentity(await readJson(join(directory, "report.json"))) !==
    comparisonIdentity(report)
  ) {
    throw new Error(
      "Pinned source report disagrees with the original observations",
    );
  }
  return { ...report, action };
}

async function executeComparison(request, environment = {}) {
  if (request.action === "verify" && measuresCampaign(request, environment)) {
    const { output } = comparisonCampaignPaths(environment, repository);
    if (output && !(await optionalEvidence(join(output, "attempt.json")))) {
      const plan = await verifyMeasurementStart(
        output,
        environment.expectedMeasurement,
      );
      const observations = await nativeHostObservations(output);
      const seal =
        (await optionalEvidence(join(output, "measurement-host.json"))) ??
        sealMeasurementHost(null, plan, observations, "interrupted");
      if (
        comparisonIdentity(observations) !==
        comparisonIdentity(seal.original?.observations)
      )
        throw Error(
          "Native host observations differ from the sealed originals",
        );
      return {
        schemaVersion: 2,
        action: "verify",
        status: "incomplete",
        cases: [],
        measurement: assessCampaignMeasurement({
          executionId: null,
          plan,
          seal,
          samples: [],
          pairedWork: false,
        }),
      };
    }
  }
  const links =
    request.action === "verify" && request.suite === "api-benchmarks"
      ? await import("../performance/batch-links.mjs")
      : undefined;
  const options = await campaignEnvironment(
    request,
    environment,
    repository,
    links?.readLinkedHeader,
  );
  if (options.campaignDirectory && request.action === "prepare") {
    options.admissions =
      request.suite === "api-benchmarks" ||
      measuresCampaign(request, options) ||
      (request.loadOnly && request.loadEngine !== "java")
        ? new Map()
        : undefined;
    await campaignSubject(options, repository, captureInstalledIdentity, true);
    if (
      request.suite === "api-benchmarks" ||
      request.suite === "api-semantics"
    ) {
      const classpath = await admitReleasedClasspath(options, true);
      const roster = await executeSelectedComparison(
        { ...request, action: "list" },
        options,
      );
      return {
        schemaVersion: 1,
        action: "prepare",
        oracle: classpath.identity,
        cases: roster.cases.map((c) => ({ ...c, status: "prepared" })),
      };
    }
  }
  const result = await executeSelectedComparison(request, options);
  if (
    options.campaignDirectory &&
    request.action === "verify" &&
    result.status !== "incomplete"
  ) {
    await publishCampaignRecord(
      options.outputDirectory,
      options.nativeObservations
        ? "native-verification.json"
        : "independent-verification.json",
      result.receipts &&
        (request.suite ?? request.scenario) === "api-benchmarks"
        ? { action: "verify", viewSha256: comparisonIdentity(result) }
        : result,
    );
  }
  return result;
}

async function executeSelectedComparison(request, environment = {}, block) {
  const suite = request.suite ?? request.scenario;
  if (
    request.jsPerformanceOnly &&
    (request.suite !== "paired-corpus" ||
      !request.measurements?.includes("performance") ||
      request.loadOnly)
  ) {
    throw new Error(
      "JavaScript-only timing requires a paired-corpus performance measurement",
    );
  }
  if (
    suite !== "api-benchmarks" &&
    (environment.benchmarkMode || environment.javaBaselinePath)
  )
    throw new Error(
      "Java timing baseline controls require the api-benchmarks suite",
    );
  if (request.loadOnly) assertIsolatedRoute(request);
  if (request.loadOnly && !request.input)
    throw new Error(
      "Phase-isolated measurements require an explicit direct-load input",
    );
  if (
    !request.loadOnly &&
    ((request.sourceTransport && !environment.sourceTiming) ||
      request.loadEngine ||
      request.materializeAxioms ||
      request.allocationProfile)
  )
    throw new Error("Load measurement controls require --load-only");
  if (request.shard && request.suite !== "release-semantics") {
    throw new Error("A shard selection requires the release-semantics suite");
  }
  if (environment.registryVersion !== undefined) {
    if (environment.offline)
      throw new Error(
        "Public-registry comparison requires registry metadata access",
      );
    if (
      environment.candidateDirectory ||
      environment.registryVersion !== PACKAGE_VERSION
    )
      throw new Error(
        "Registry comparisons require the exact public package version and a separate candidate selection",
      );
    const ontologyScenarios = [
      "direct-load",
      "closure-roundtrip",
      "strict-first",
    ];
    const selectionError =
      "Select a direct or closure ontology comparison for public-registry evidence";
    if (
      !["run", "verify"].includes(request.action) ||
      !(request.input?.length || request.suite) ||
      (request.scenario && !ontologyScenarios.includes(request.scenario))
    )
      throw new Error(selectionError);
    const entries =
      block?.entries ?? comparisonCases(request, environment.catalogue);
    if (
      entries.some(
        ({ definition }) => !ontologyScenarios.includes(definition.scenario),
      )
    )
      throw new Error(selectionError);
    if (!isAbsolute(environment.outputDirectory ?? ""))
      throw new Error(
        "Registry evidence requires an absolute output directory",
      );
    assertRegistryQualificationOutputDirectory(environment.outputDirectory);
    return executeComparisonCases(request, environment, entries, block);
  }
  if (block)
    return executeComparisonCases(request, environment, block.entries, block);
  if (
    request.suite === "format-performance" ||
    request.scenario === "format-performance"
  ) {
    if (
      request.action !== "list" &&
      isAbsolute(environment.outputDirectory ?? "")
    ) {
      assertSourceQualificationOutputDirectory(
        repository,
        environment.outputDirectory,
      );
    }
    if (request.action === "run")
      throw Error("Run parser programs through the performance command");
    return runFormatPerformance(request, environment, repository);
  }
  if (
    request.suite === "rdfxml-corpus" ||
    request.scenario === "rdfxml-corpus"
  ) {
    if (
      request.action !== "list" &&
      isAbsolute(environment.outputDirectory ?? "")
    ) {
      assertSourceQualificationOutputDirectory(
        repository,
        environment.outputDirectory,
      );
    }
    return runRdfXmlCorpusComparison(request, environment, repository);
  }
  if (
    request.suite === "api-semantics" ||
    request.scenario === "api-semantics"
  ) {
    if (
      request.action !== "list" &&
      isAbsolute(environment.outputDirectory ?? "")
    ) {
      assertSourceQualificationOutputDirectory(
        repository,
        environment.outputDirectory,
      );
    }
    return runBenchmarkApiSemanticsComparison(
      request,
      benchmarkEnvironment(environment),
    );
  }
  if (request.suite === "io-admission" || request.scenario === "io-admission") {
    if (
      request.action !== "list" &&
      isAbsolute(environment.outputDirectory ?? "")
    ) {
      assertSourceQualificationOutputDirectory(
        repository,
        environment.outputDirectory,
      );
    }
    return runBenchmarkIoComparison(request, environment);
  }
  if (request.suite === "release-semantics") {
    if (
      request.input ||
      request.profile ||
      request.parsingMode ||
      request.scenario ||
      request.measurements ||
      request.imports ||
      request.javaXml ||
      request.javaTurtle ||
      request.format
    ) {
      throw new Error(
        "The release corpus owns its complete case and measurement selection",
      );
    }
    if (request.action === "list" && !request.shard) {
      const roster = corpusQualificationRoster(comparisonCases);
      const { cells, ...metadata } = roster;
      return {
        ...metadata,
        rosterSha256: comparisonIdentity(roster),
        cases: cells,
        shards: corpusQualificationShards(comparisonCases, roster),
      };
    }
    if (request.shard) {
      if (
        !["prepare", "run", "verify"].includes(request.action) ||
        (request.action !== "prepare" && !environment.candidateDirectory) ||
        environment.corpusReceipts ||
        environment.corpusArtifacts
      ) {
        throw new Error(
          "Shadow shards require their own run and an installed candidate",
        );
      }
      const roster = corpusQualificationRoster(comparisonCases);
      const shard = corpusQualificationShards(comparisonCases, roster).find(
        ({ shardId }) => shardId === request.shard,
      );
      if (!shard || shard.platform !== process.platform)
        throw new Error(
          "The required corpus shard does not belong to this runner",
        );
      const { action } = request;
      const historical = ["rdfxml-writer", "canonical-vowl-dl"].includes(
        shard.selection.suite,
      );
      const selected = {
        action,
        ...shard.selection,
        plannedCases: shard.caseIds,
      };
      const options = { ...environment, catalogue: comparisonCatalogue };
      if (action === "prepare" && historical) {
        const oracle = await admitPinnedSourceClasspath(
          referenceCheckout(options),
          { referenceDistributionPath: referenceDistribution(options) },
        );
        return { schemaVersion: 1, action, shard, oracle: oracle.identity };
      }
      const result = await executeComparison(selected, options);
      if (action !== "verify") return { ...result, shard };
      const directory = options.outputDirectory;
      const reportBytes = await readFile(join(directory, "report.json"));
      const report = JSON.parse(reportBytes);
      const attempt = await readJson(
        join(
          directory,
          historical ? "pinned-source-attempt.json" : "attempt.json",
        ),
      );
      if (
        attempt.candidate?.mode !== "INSTALLED_CANDIDATE" ||
        report.executionId !== result.executionId
      )
        throw new Error(
          "Shadow verification requires the original installed shard",
        );
      return {
        ...result,
        shard,
        rosterSha256: comparisonIdentity(roster),
        reportSha256: sha256(reportBytes),
        candidate: attempt.candidate,
        oracle: historical ? attempt.reference : attempt.oracle,
        jdk: historical ? attempt.jdk : attempt.oracle.jdk,
      };
    }
    if (
      request.action === "verify" &&
      isAbsolute(environment.corpusArtifacts ?? "") &&
      !environment.corpusReceipts
    ) {
      const { readHostedCorpus } =
        await import("../../scripts/release-corpus-artifacts.mjs");
      return readHostedCorpus(await readJson(environment.corpusArtifacts));
    }
    if (
      request.action !== "verify" ||
      environment.corpusArtifacts ||
      !isAbsolute(environment.corpusReceipts ?? "")
    ) {
      throw new Error(
        "Select the trusted corpus receipt input for shadow verification",
      );
    }
    return reconcileCorpusReceipts(
      await readJson(environment.corpusReceipts),
      comparisonCases,
    );
  }
  if (isReferenceCapture(request.suite)) {
    if (
      request.action !== "list" &&
      isAbsolute(environment.outputDirectory ?? "")
    ) {
      assertSourceQualificationOutputDirectory(
        repository,
        environment.outputDirectory,
      );
    }
    return runReferenceCapture(request, environment);
  }
  if (
    request.suite === "api-benchmarks" ||
    request.scenario === "api-benchmarks"
  ) {
    if (
      request.action !== "list" &&
      isAbsolute(environment.outputDirectory ?? "")
    ) {
      assertSourceQualificationOutputDirectory(
        repository,
        environment.outputDirectory,
      );
    }
    const links =
      request.action === "verify"
        ? await import("../performance/batch-links.mjs")
        : undefined;
    return runBenchmarkComparison(
      request,
      benchmarkEnvironment(environment),
      undefined,
      environment[originalMemory],
      links,
    );
  }
  return executeComparisonCases(
    request,
    environment,
    comparisonCases(request, environment.catalogue),
  );
}

/** Shared admission callbacks for the controller and post-drain replay. */
function blockOwners() {
  return {
    captureInstalledIdentity,
    checkPilotHost,
    nativeHostObservations,
    prepareTimedCase,
    replayBalancedPilot,
    replayTimedCase,
  };
}

/** Internal Job entry. Neither request nor environment can opt into this
 * path. Resolve the original selection before applying campaign defaults. */
export async function runProtectedBlock(input, publish) {
  const {
    request,
    environment,
    start,
    grant,
    registryMetadata,
    method,
    seed,
    controls,
    scratch,
    dispatch,
    directory,
  } = frozenSnapshot(input);
  if (
    !grant?.gate ||
    !grant.nonce ||
    start?.protectedJob !== true ||
    start.platform !== "win32" ||
    typeof publish !== "function" ||
    dispatch?.launch !== comparisonIdentity(start)
  )
    throw Error("Expected a protected comparison block launch");
  const { output } = comparisonCampaignPaths(environment, repository);
  const measurementHostPath = join(output, "host-observations.jsonl");
  const { runBlockController } = await import("../performance/runner.mjs");
  let handoff;
  return runBlockController(
    {
      measurementHostPath,
      nodeHeapMiB: start.requestedMemory.nodeHeapMiB,
      memoryBudgetMiB: start.requestedMemory.jobMiB,
    },
    grant,
    (result) => publish({ ...handoff, result }),
    async () => {
      const { selectBlock } = await import("../performance/block-plan.mjs");
      const selection = await selectBlock(
        request,
        environment,
        replayBalancedPilot,
      );
      if (selection.pilotClosure || !selection.expectedMeasurement.protectedJob)
        throw Error("No admitted comparison block");
      const { expectedMeasurement, entries, campaign } = selection;
      assert.equal(selection.mode === "PUBLIC_REGISTRY", !!registryMetadata);
      const selected = {
        ...selection.environment,
        expectedMeasurement,
        measurementHostPath,
        measurement: start,
        ...(campaign && { campaignRevision: start.requestedSubject }),
      };
      const { checkBlockAdmission, verifyBlockLaunch } =
        await import("../performance/block-host.mjs");
      const { subject } = await verifyBlockLaunch({
        request: selection.request,
        settings: environment,
        environment: selected,
        output,
      });
      if (campaign) assert.notEqual(selection.mode, "PUBLIC_REGISTRY");
      else assert.equal(subject, selection.mode);
      checkBlockAdmission(
        await nativeHostObservations(output),
        start.envelope ?? start.comparisonMemory.limits,
      );
      selected.localSeeds = new Map(selected.localSeeds);
      const options = await campaignEnvironment(
        selection.request,
        selected,
        repository,
      );
      return executeSelectedComparison(selection.request, options, {
        entries,
        registryMetadata,
        invocation: { request, environment, start },
        binding: { method, seed, controls, scratch, dispatch, directory },
        retain(originals) {
          handoff = originals;
        },
      });
    },
  );
}

function blockAcquisition(options, manifestSha256) {
  return {
    manifestSha256,
    ...(options.registryMetadata && {
      registryMetadata: options.registryMetadata,
    }),
    ...(options.campaignBinding && {
      campaignBinding: options.campaignBinding,
    }),
    ...(options.campaignPacked && {
      candidateDirectory: options.candidateDirectory,
    }),
  };
}

async function prepareBlockWorkload(block, attempt, options, java, confirm) {
  const { admitBlock } = await import("../performance/block-plan.mjs");
  const { candidate, executionId } = attempt;
  const { start } = block.invocation;
  const { scratch } = block.binding;
  const { manifestSha256 } = java.helperBuild;
  let admitted;
  if (candidate.mode === "SOURCE") {
    const { admitBlockSources } =
      await import("../performance/block-subjects.mjs");
    admitted = await admitBlockSources(start, candidate, scratch);
  } else {
    const { admitBlockPacked } =
      await import("../performance/block-packed.mjs");
    const settings = { ...options };
    delete settings.admissions;
    delete settings.javaLoadSeries;
    admitted = await admitBlockPacked(
      start,
      candidate,
      settings,
      scratch,
      captureInstalledIdentity,
    );
  }
  const { installations } = admitted;
  const acquisition = blockAcquisition(options, manifestSha256);
  const binding = frozenSnapshot({
    ...block.binding,
    acquisition,
    installations,
  });
  for (const entry of block.entries)
    await initializeCase(options.outputDirectory, entry);
  const jsRuntime = await prepareComparisonRuntime(binding.installations[1]);
  const baselineSubject =
    binding.installations[2] &&
    (await prepareComparisonRuntime(binding.installations[2]));
  const workload = await admitBlock(
    { ...block.invocation, attempt, ...binding },
    {
      ...blockOwners(),
      java,
      prepareTimedCase(entry, settings, ...rest) {
        return prepareTimedCase(entry, { ...settings, jsRuntime }, ...rest);
      },
    },
  );
  const { environment, observations, pins } = workload;
  const samples = [];
  const javaPins = [];
  block.retain({
    executionId,
    manifestSha256,
    binding,
    pins,
    samples,
    javaPins,
  });
  const samplers = observations.map(({ caseId, jsRequest, nativeRequest }) =>
    publicLoadSampler({
      directory: join(options.outputDirectory, caseId),
      environment: {
        ...environment,
        timeoutMs: options.timeoutMs,
        measurement: attempt.protocols.measurement,
        jsRuntime,
        baselineSubject,
      },
      java,
      jsRequest,
      nativeRequest,
      block: true,
    }),
  );
  return {
    block: frozenSnapshot(workload.block),
    environment,
    async sample(entry, slot, turn, setJvm) {
      const index = entry.n - 1;
      if (
        observations[index]?.caseId !== entry.caseId ||
        entry.executionId !== executionId ||
        slot.caseId !== entry.caseId ||
        (turn.role === "baseline" && !binding.installations[2])
      )
        throw Error("Changed comparison worker selection");
      const sample = await samplers[index](slot, (pin, settings) => {
        javaPins.push(pin);
        setJvm(settings);
      });
      samples.push(frozenSnapshot(sample));
      return sample;
    },
    async verify() {
      await jsRuntime.check();
      await baselineSubject?.check();
      await workload.verify();
      await confirm();
    },
  };
}

async function initializeCase(output, entry) {
  const directory = join(output, entry.caseId);
  await mkdir(directory);
  await publishComparisonJson(directory, "case.json", {
    caseId: entry.caseId,
    ...entry.definition,
  });
  return directory;
}

function assertIsolatedRoute({ suite, scenario }) {
  if (
    suite !== undefined ||
    (scenario !== undefined && scenario !== "direct-load")
  )
    throw Error("Isolated loads require direct-load without a suite");
}

function isolatedSelection(request, entries) {
  const isolatedLoad = request.loadOnly
    ? {
        engines:
          request.loadEngine && request.loadEngine !== "both"
            ? [request.loadEngine]
            : ["js", "java"],
        sourceTransport: request.sourceTransport ?? "auto",
        materializeAxioms: Boolean(request.materializeAxioms),
        allocationProfile: Boolean(request.allocationProfile),
      }
    : undefined;
  if (
    isolatedLoad &&
    (entries.some((entry) => entry.definition.scenario !== "direct-load") ||
      !["string", "stream", "auto"].includes(isolatedLoad.sourceTransport) ||
      isolatedLoad.engines.some((engine) => !["js", "java"].includes(engine)) ||
      (isolatedLoad.allocationProfile && request.loadEngine !== "js") ||
      request.measurements)
  )
    throw new Error("Invalid isolated load selection");
  return isolatedLoad;
}

/** Internal selection shared by the owner and the protected Job. */
export async function selectIsolatedInvocation(request, settings) {
  assert.equal(request.action, "run");
  assert.equal(request.loadOnly, true);
  assertIsolatedRoute(request);
  for (const key of Object.keys(request)) {
    if (request[key] === undefined) continue;
    assert.ok(
      [
        "action",
        "loadOnly",
        "input",
        "scenario",
        "profile",
        "parsingMode",
        "imports",
        "javaXml",
        "javaTurtle",
        "loadEngine",
        "sourceTransport",
        "materializeAxioms",
        "allocationProfile",
      ].includes(key),
      "Unexpected isolated request " + key,
    );
  }
  assert.ok(request.input && request.input.length);
  assert.ok(
    request.loadEngine === undefined ||
      ["js", "java", "both"].includes(request.loadEngine),
  );
  for (const key of ["materializeAxioms", "allocationProfile"])
    if (request[key] !== undefined)
      assert.equal(typeof request[key], "boolean");
  assert.ok(!usesJavaRdfLoad(request, settings));
  if (settings.memoryGuard !== undefined)
    assert.equal(settings.memoryGuard, true);
  for (const key of ["offline", "reservedHost"])
    if (settings[key] !== undefined)
      assert.equal(typeof settings[key], "boolean");
  if (settings.timeoutMs !== undefined)
    assert.ok(
      Number.isSafeInteger(settings.timeoutMs) && settings.timeoutMs > 0,
    );
  normalizeBackgroundCpuLimit(settings.backgroundCpuLimit);
  for (const key of Object.keys(settings)) {
    if (settings[key] === undefined) continue;
    assert.ok(
      [
        "cacheDirectory",
        "outputDirectory",
        "localSeeds",
        "offline",
        "javaHome",
        "javaSelection",
        "mavenDirectory",
        "classpathFile",
        "javaBuildCacheDirectory",
        "envelopeName",
        "memoryBudgetMiB",
        "nodeHeapMiB",
        "javaHeapMiB",
        "memoryGuard",
        "performanceProtocol",
        "timeoutMs",
        "reservedHost",
        "backgroundCpuLimit",
      ].includes(key),
      "Unexpected isolated option " + key,
    );
  }
  const entries = measurementCases(request);
  const isolatedLoad = isolatedSelection(request, entries);
  assert.ok(
    entries.length &&
      entries.every(
        ({ definition }) =>
          !definition.originalRdfXml &&
          !definition.loadSequence &&
          definition.syntaxCoverage?.pairing !== "unsupported" &&
          definition.oracle?.kind !== "pinned-source",
      ),
  );
  const memory = await resolveComparisonMemory(
    request,
    settings,
    entries.map(({ input }) => input.id),
  );
  assert.equal(memory.protocol, "isolated");
  const options = { ...settings, ...comparisonLoadSettings(memory) };
  const performanceProtocol = measurementProtocol(options);
  assert.equal(Object.keys(performanceProtocol).length, 3);
  const { checkIsolatedSize } = await import("../performance/records.mjs");
  checkIsolatedSize(
    entries.length,
    performanceProtocol.coldSamples,
    undefined,
    {
      comparisonMemory: memory,
      engine: isolatedLoad.engines.includes("java") ? "java" : "javascript",
    },
  );
  const roster = measurementRoster(entries, {
    isolatedLoad,
    performanceProtocol,
  });
  return { entries, options, isolatedLoad, performanceProtocol, roster };
}

async function isolatedLaunch(binding) {
  const { request, settings, method, runs, launchId, installation } = binding;
  const selection = await selectIsolatedInvocation(request, settings);
  const { options, isolatedLoad, performanceProtocol, roster, entries } =
    selection;
  const output = options.outputDirectory;
  assert.ok(isAbsolute(output) && isAbsolute(options.cacheDirectory));
  assertSourceQualificationOutputDirectory(repository, output);
  assert.equal(isolatedLoad.engines.includes("js"), Boolean(installation));
  assert.equal(runs.length, isolatedLoad.engines.length);
  const start = {
    launchId,
    platform: process.platform,
    protectedJob: process.platform === "win32",
    measurementScope: "manager-load",
    sourceTiming: null,
    requestedProtocol: performanceProtocol,
    requestedMemory: {
      jobMiB: options.memoryBudgetMiB,
      nodeHeapMiB: options.nodeHeapMiB,
      javaHeapMiB: options.javaHeapMiB ?? null,
    },
    envelope: options.envelope ?? null,
    comparisonMemory: options.comparisonMemory,
    isolatedLoad,
    roster,
    method,
    runs,
    required: entries.map(({ caseId }) => caseId),
    subject: installation?.identity ?? null,
    packed: installation
      ? installation.identity.source !== "signed-source"
      : true,
    reservedHost: options.reservedHost === true,
    backgroundCpuLimit: normalizeBackgroundCpuLimit(options.backgroundCpuLimit),
    backgroundCpuProtocol,
  };
  return {
    entries,
    output,
    start,
    options: {
      ...options,
      isolatedLoad,
      performanceProtocol,
      measurement: start,
      measurementHostPath: join(output, "host-observations.jsonl"),
    },
  };
}

async function checkIsolatedSubject(slot) {
  const { root, identity, consumerDirectory, packageDirectory, controlDigest } =
    slot;
  assert.equal(await realpath(root), root);
  assert.equal(consumerDirectory, join(root, "consumer"));
  assert.equal(
    packageDirectory,
    join(consumerDirectory, "node_modules", "owlapi"),
  );
  let admitted;
  if (identity.source === "signed-source") {
    const { reopenSignedSource, signedSourceCoordinate } =
      await import("../performance/subject.mjs");
    admitted = await reopenSignedSource(
      signedSourceCoordinate(identity.commit),
      root,
      identity,
    );
  } else {
    assert.ok(["npm", "archive"].includes(identity.source));
    const path = join(root, "package.tgz");
    assert.equal(sha256(await readFile(path)), identity.archive);
    admitted = await admitInstalledCandidate(
      consumerDirectory,
      await readConsumerControls(consumerDirectory),
      path,
      { name: identity.name, version: identity.version },
      slot.measurementCache,
    );
  }
  assert.equal(admitted.controlDigest, controlDigest);
  assert.equal(await admitted.verify(), identity.installed);
  return { ...slot, runtimeEdges: admitted.runtimeEdges };
}

/** Rebuild the attempt from fixed inputs. Only the Job compiles the helper.
 * Drain checks its manifest, JDK and ordered release classpath in place. */
async function admitIsolated(binding, environment, prepare) {
  const { method, runs, installation, directory } = binding;
  const { entries, output, start, options } = await isolatedLaunch(binding);
  const { isolatedLoad } = start;
  const { checkHarness, benchmarkPolicy, releasedJavaIdentity } =
    await import("../performance/plan.mjs");
  const { verifyInputs } = await import("../performance/verify-inputs.mjs");
  const expected = { ...start };
  delete expected.launchId;
  async function checkLaunch() {
    await checkHarness(method);
    const original = await verifyMeasurementStart(output, expected);
    assert.ok(jsonEquals(original, start), "Changed isolated launch");
    await replayComparisonMemory(
      original.comparisonMemory,
      binding.request,
      binding.settings,
      entries.map(({ input }) => input.id),
    );
    if (installation) return checkIsolatedSubject(installation);
  }
  const checked = await checkLaunch();
  if (prepare && checked)
    options.jsRuntime = await prepareComparisonRuntime(checked);
  options.localSeeds = new Map(options.localSeeds);
  options.packageDirectory = installation?.packageDirectory ?? null;
  options.consumerDirectory = installation?.consumerDirectory ?? null;
  let java;
  let oracle = null;
  let nativeIdentity;
  if (isolatedLoad.engines.includes("java")) {
    if (prepare)
      java = await compileComparisonOracle(
        options,
        output,
        await admitReleasedClasspath(options),
      );
    oracle = await verifyCompiledOracle(output, options, true);
    if (prepare) {
      assert.deepEqual(oracle.identity, java.identity);
      assert.equal(oracle.javaVmName, java.javaVmName);
      assert.equal(oracle.manifestSha256, java.helperBuild.manifestSha256);
    }
    const { jdk, harnessDigests, ...release } = oracle.identity;
    assert.ok(harnessDigests.length);
    nativeIdentity = releasedJavaIdentity(
      { javaHeapMiB: start.requestedMemory.javaHeapMiB },
      release,
      jdk,
    );
  }
  const participants = isolatedLoad.engines.map((engine, i) => ({
    engine,
    run: runs[i],
    identity: engine === "java" ? nativeIdentity : installation.identity,
  }));
  const policy = await benchmarkPolicy();
  const inputs = {
    measurement: start,
    participants,
    policy,
    oracle,
    node: process.version,
    harnessSha256: await currentHarnessIdentity(),
  };
  const executionId = comparisonIdentity(inputs);
  const attempt = { schemaVersion: 1, executionId, ...inputs };
  if (prepare) await publishComparisonJson(output, "attempt.json", attempt);
  const requests = [];
  const cases = [];
  for (const entry of entries) {
    if (prepare) await initializeCase(output, entry);
    const { caseId, definition } = entry;
    const pair = caseRequests(
      entry,
      options,
      oracle?.identity,
      ["load-only"],
      executionId,
      await resolvedDocuments(entry, options, false),
    );
    requests.push(pair);
    cases.push({
      t: "case",
      n: cases.length + 1,
      caseId,
      definition,
      executionId,
      admission: comparisonIdentity({ attempt, requests: pair }),
    });
  }
  async function verify() {
    await checkLaunch();
    await options.jsRuntime?.check();
    assert.ok(
      jsonEquals(await readJson(join(output, "attempt.json")), attempt),
      "Changed isolated attempt",
    );
    if (oracle)
      assert.deepEqual(
        await verifyCompiledOracle(output, options, true),
        oracle,
      );
    for (const { caseId, definition } of entries)
      assert.ok(
        jsonEquals(await readJson(join(output, caseId, "case.json")), {
          caseId,
          ...definition,
        }),
        "Changed isolated case",
      );
  }
  if (!prepare) {
    await verify();
    for (const [i, { caseId }] of entries.entries()) {
      const { groups } = plannedLoadWorkers(caseId, options);
      for (const { positions } of groups)
        for (const slot of positions) {
          const pair = requests[i];
          const subject =
            slot.engine === "js" ? pair.jsRequest : pair.nativeRequest;
          const actual = await readJson(
            join(output, caseId, slot.sampleId + "-request.json"),
          );
          assert.ok(
            jsonEquals(actual, {
              ...subject,
              performance: workerProtocol(slot, isolatedLoad),
              ...(slot.engine === "java" &&
                start.comparisonMemory && { javaObservation: true }),
            }),
            "Changed isolated worker request",
          );
        }
    }
    await verifyInputs(requests.map(({ jsRequest }) => jsRequest));
  }
  return {
    input: {
      method,
      policy,
      participants,
      cases,
      start,
      isolatedLoad,
      environment,
      directory,
      output,
    },
    attempt,
    requests,
    options,
    java,
    verify,
  };
}

async function protectedIsolatedWorker(block, request, environment, publish) {
  const { grant, binding } = block;
  const { output, options, start } = await isolatedLaunch(binding);
  assert.deepEqual(request, binding.request);
  assert.deepEqual(environment, {
    ...options,
    localSeeds: new Map(options.localSeeds),
  });
  const { checkBlockAdmission } = await import("../performance/block-host.mjs");
  const { runIsolatedController } =
    await import("../performance/isolated-trial.mjs");
  const samples = [];
  const javaPins = [];
  let executionId;
  await runIsolatedController(
    options,
    grant,
    (result) => publish({ result, samples, executionId, javaPins }),
    async (host) => {
      checkBlockAdmission(
        await nativeHostObservations(output),
        start.envelope ?? start.comparisonMemory.limits,
      );
      const admitted = await admitIsolated(binding, host.environment, true);
      executionId = admitted.attempt.executionId;
      return {
        ...admitted,
        retain: (sample) => samples.push(sample),
        retainJava: (pin) => javaPins.push(pin),
      };
    },
    publicLoadSampler,
  );
}

/** Validate the entire cold roster with the existing isolated report owner.
 * The result remains diagnostic where work differs or profiling is active. */
export function isolatedOutcomes(start, executionId, samples) {
  const { isolatedLoad, required, requestedProtocol, roster } = start;
  assert.equal(samples.length, roster.length);
  const groups = new Map(
    required.map((id) => [
      id,
      Object.fromEntries(
        isolatedLoad.engines.map((engine) => [engine, { cold: [] }]),
      ),
    ]),
  );
  for (const [i, sample] of samples.entries()) {
    const { caseId, sampleId } = roster[i];
    assert.equal(sample.executionId, executionId);
    assert.equal(sample.caseId, caseId);
    assert.equal(sample.sampleId, sampleId);
    const engine = sampleId.split("-")[0];
    groups.get(caseId)[engine].cold.push(sample);
  }
  return required.map((caseId) => ({
    caseId,
    ...(start.comparisonMemory && { budget: { status: "unassessed" } }),
    ...isolatedLoadReport(
      groups.get(caseId),
      { ...isolatedLoad, coldSamples: requestedProtocol.coldSamples },
      { caseId, executionId },
    ),
  }));
}

async function drainIsolated(binding, reply) {
  const { checkBlockSeal } = await import("../performance/block-host.mjs");
  const { start, options, output } = await isolatedLaunch(binding);
  const { samples, executionId } = reply;
  const host = await readJson(join(output, "measurement-host.json"));
  const { admission } = checkBlockSeal(
    await readFile(options.measurementHostPath),
    host,
    executionId,
    start,
  );
  for (const { workerWindow } of samples) {
    assert.ok(workerWindow.startedAtMs >= Date.parse(admission.timestamp));
    assert.ok(
      workerWindow.finishedAtMs <=
        Date.parse(host.original.observations.at(-1).timestamp),
    );
  }
  const { input, attempt } = await admitIsolated(
    binding,
    {
      platform: process.platform,
      arch: arch(),
      release: release(),
      cpu: cpus()[0].model,
      runtime: process.version,
      heapMiB: options.nodeHeapMiB,
      jobMiB: admission.budgetMiB,
      affinity: admission.processor.appliedMask,
      power: admission.powerPlan ?? "unavailable",
      compileCache: false,
    },
    false,
  );
  assert.equal(executionId, attempt.executionId);
  if (start.comparisonMemory && attempt.oracle) {
    input.javaEvidence = {
      jdk: attempt.oracle.identity.jdk,
      javaVmName: attempt.oracle.javaVmName,
      pins: reply.javaPins,
    };
  } else assert.equal(reply.javaPins?.length ?? 0, 0);
  const measurement = assessCampaignMeasurement({
    executionId,
    plan: start,
    seal: host,
    samples,
    pairedWork: false,
  });
  return { input, attempt, samples, measurement };
}

/** Isolated measurements are independent even when both engines run. */
export async function measureProtectedIsolated(
  request,
  environment,
  coordinate,
  directory,
) {
  const snapshot = structuredClone({
    request,
    settings: {
      ...environment,
      localSeeds: [...(environment.localSeeds ?? [])],
    },
    coordinate,
  });
  const clean = (value) =>
    Object.fromEntries(
      Object.entries(value).filter(([, item]) => item !== undefined),
    );
  request = clean(snapshot.request);
  const settings = clean(snapshot.settings);
  coordinate = snapshot.coordinate;
  comparisonIdentity({ request, settings });
  const { requireMeasurementHost } = await import("../performance/runner.mjs");
  requireMeasurementHost();
  const { isolatedLoad } = await selectIsolatedInvocation(request, settings);
  assert.equal(Boolean(coordinate), isolatedLoad.engines.includes("js"));
  assert.ok(
    isAbsolute(settings.outputDirectory) && isAbsolute(settings.cacheDirectory),
  );
  assertSourceQualificationOutputDirectory(
    repository,
    settings.outputDirectory,
  );
  const { newRunId, readRun, defaultRunDirectory, preflightRuns } =
    await import("../performance/records.mjs");
  if (directory === undefined) directory = defaultRunDirectory(homedir());
  assert.ok(isAbsolute(directory));
  const { measurementMethod } = await import("../performance/plan.mjs");
  const { measureIsolated, retainIsolated } =
    await import("../performance/isolated-trial.mjs");
  const method = await measurementMethod();
  return withComparisonHostLock(async () => {
    preflightRuns(directory);
    let installation = null;
    let subject;
    let root;
    let keep = false;
    try {
      if (coordinate) {
        const { admitSignedSource, installSubject, signedSourceCoordinate } =
          await import("../performance/subject.mjs");
        root = await mkdtemp(
          join(await realpath(tmpdir()), "owlapi-isolated-"),
        );
        if (coordinate.source === "signed-source") {
          subject = await admitSignedSource(
            signedSourceCoordinate(coordinate.commit),
            root,
          );
        } else if (coordinate.source === "candidate") {
          assert.equal(settings.offline, true);
          const { isolatedCandidate } =
            await import("../performance/block-packed.mjs");
          subject = await isolatedCandidate(
            coordinate.root,
            root,
            coordinate.privateCache,
            captureInstalledIdentity,
          );
        } else {
          assert.ok(
            !settings.offline,
            "Package acquisition requires registry authentication",
          );
          subject = await installSubject(coordinate, root);
        }
        const { identity, consumerDirectory, packageDirectory, controlDigest } =
          subject;
        installation = {
          root,
          ...(coordinate.source === "candidate" && {
            measurementCache: join(root, "npm-cache"),
          }),
          identity,
          consumerDirectory,
          packageDirectory,
          controlDigest,
        };
      }
      const binding = frozenSnapshot({
        request,
        settings,
        installation,
        method,
        directory,
        launchId: randomUUID(),
        runs: isolatedLoad.engines.map(() => newRunId()),
      });
      const { options, start, output } = await isolatedLaunch(binding);
      await mkdir(directory, { recursive: true });
      await mkdir(dirname(output), { recursive: true });
      await mkdir(output);
      await publishComparisonJson(output, "measurement-start.json", {
        plan: start,
        sha256: comparisonIdentity(start),
      });
      let reply;
      let cases;
      let measurement;
      let privatePin;
      const paths = await measureIsolated({
        blockLaunchReceipt,
        async retain(value, prepared) {
          privatePin = await retainIsolated(output, prepared, value);
        },
        async dispatch(grant) {
          try {
            reply = await runWindowsComparisonJob(
              request,
              options,
              fileURLToPath(import.meta.url),
              { kind: "isolated-load/1", grant, binding },
            );
            return reply.result;
          } finally {
            const attempt = await optionalEvidence(
              join(output, "attempt.json"),
            );
            const seal = sealMeasurementHost(
              attempt?.executionId ?? null,
              start,
              await nativeHostObservations(output),
              reply ? "exited" : "interrupted",
            );
            await publishComparisonJson(output, "measurement-host.json", seal);
          }
        },
        async reopen() {
          if (subject)
            assert.equal(
              await subject.verify(),
              installation.identity.installed,
            );
          const retained = await drainIsolated(binding, reply);
          cases = isolatedOutcomes(start, reply.executionId, reply.samples);
          measurement = retained.measurement;
          return retained;
        },
      });
      assert.equal(paths.length, binding.runs.length);
      for (const [i, path] of paths.entries()) {
        const pin = reply.result.prepared[i];
        assert.equal(path, join(directory, binding.runs[i] + ".jsonl"));
        assert.equal(sha256(await readFile(path)), pin.sha256);
        const record = await readRun(path);
        assert.equal(record.run.run, binding.runs[i]);
        assert.equal(record.run.launch, comparisonIdentity(start));
        assert.deepEqual(record.plan.comparisonMemory, start.comparisonMemory);
        assert.deepEqual(record.end, pin.end);
      }
      return {
        executionId: reply.executionId,
        paths,
        cases,
        measurement,
        pin: privatePin,
      };
    } catch (error) {
      keep = error instanceof ControllerDrainError;
      throw error;
    } finally {
      if (root && !keep) await rm(root, { recursive: true, force: true });
    }
  });
}

async function executeComparisonCases(request, environment, available, block) {
  if (
    !block &&
    request.action === "run" &&
    (request.measurements?.includes("performance") || environment.measurement)
  )
    throw Error("Public timing requires a comparison block");
  const planned = request.plannedCases ? new Set(request.plannedCases) : null;
  const entries = planned
    ? available.filter(({ caseId }) => planned.has(caseId))
    : available;
  const isolatedLoad = isolatedSelection(request, entries);
  if (planned && (entries.length === 0 || entries.length !== planned.size))
    throw new Error(
      "The frozen corpus shard differs from the selected case registry",
    );
  if (request.action === "list") {
    return {
      schemaVersion: 1,
      cases: entries.map(({ caseId, definition }) => ({
        caseId,
        ...definition,
      })),
    };
  }
  const options = {
    ...environment,
    isolatedLoad,
    admissions: undefined,
    packageDirectory: environment.packageDirectory ?? repository,
  };
  if (
    options.sourceTiming &&
    entries.some(({ definition }) => definition.scenario !== "direct-load")
  )
    throw Error(
      "Source-through-load timing is defined only for the public direct-load workload",
    );
  if (
    options.balanced &&
    entries.some(({ definition }) => definition.scenario !== "direct-load")
  )
    throw Error("Balanced comparison requires the public direct-load workload");
  if (environment.registryVersion !== undefined)
    options.registryMetadata = block
      ? block.registryMetadata
      : await fetchRegistryMetadata(environment.registryVersion);
  if (request.action !== "prepare" || options.outputDirectory !== undefined) {
    if (!isAbsolute(options.outputDirectory ?? ""))
      throw new Error("Comparison requires an absolute output directory");
    assertSourceQualificationOutputDirectory(
      repository,
      options.outputDirectory,
    );
  }
  if (
    entries.some(
      ({ definition }) => definition.oracle?.kind === "pinned-source",
    ) &&
    !referenceCheckout(options) &&
    !referenceDistribution(options)
  )
    throw new Error(
      "Set OWLAPI_REFERENCE_CHECKOUT to the pinned Java checkout or OWLAPI_REFERENCE_DISTRIBUTION to its verified distribution",
    );
  if (options.candidateDirectory && !isAbsolute(options.candidateDirectory)) {
    throw new Error("An absolute retained candidate directory is required");
  }
  if (selectsWriter(request) || selectsVowl(request))
    return executePinnedSourceComparison(request, options, entries);
  if (!["prepare", "run", "verify"].includes(request.action))
    throw new Error(`Unknown comparison action ${request.action}`);
  const isLiteral = literalScenarios.includes(request.scenario);
  const behaviorOnly =
    isLiteral ||
    selectsPublicBehavior(request) ||
    request.suite === recordedIfcowlSuite ||
    entries.every(
      ({ definition }) => definition.syntaxCoverage?.pairing === "unsupported",
    );
  // The released Turtle parser grows its literal buffer incrementally. Give
  // this explicitly selected stress case the same wall-time as the old probe.
  if (
    request.scenario === "large-literal-roundtrip" &&
    options.timeoutMs === undefined
  ) {
    options.timeoutMs = 600_000;
  }
  if (request.scenario === "strict-first" && options.timeoutMs === undefined) {
    // Both attempts share one worker and need the ordinary load allowance.
    options.timeoutMs = 240_000;
  }
  const measurements = [
    ...new Set(
      request.measurements ??
        (isolatedLoad
          ? ["load-only"]
          : behaviorOnly
            ? ["behavior"]
            : ["structure", "behavior"]),
    ),
  ].sort();
  if (
    !measurements.length ||
    measurements.some(
      (measurement) =>
        !(
          isolatedLoad
            ? ["load-only"]
            : ["structure", "behavior", "performance"]
        ).includes(measurement),
    )
  ) {
    throw new Error("Unknown comparison measurement");
  }
  if (
    behaviorOnly &&
    (measurements.length !== 1 || measurements[0] !== "behavior")
  ) {
    throw new Error("The selected scenarios supply only behavior evidence");
  }
  if (
    entries.some(({ definition }) => definition.originalRdfXml) &&
    !measurements.includes("structure")
  ) {
    throw new Error("Entity-free RDF/XML requires a structural measurement");
  }
  options.performanceProtocol = measurementProtocol(environment);
  options.jsPerformanceOnly = request.jsPerformanceOnly === true;
  if (
    measurements.includes("performance") &&
    !isolatedLoad &&
    !options.jsPerformanceOnly
  )
    options.javaLoadSeries = planJavaLoadSeries(entries);
  if (options.nativeObservations) {
    if (
      !options.campaignDirectory ||
      request.suite !== "paired-corpus" ||
      request.action !== "verify"
    )
      throw Error(
        "Native observation verification requires a paired-corpus campaign verify",
      );
    return verifyNativeObservations(entries, measurements, options);
  }
  if (request.action === "verify")
    return verifyComparison(entries, measurements, options);
  const cases = [];
  if (request.action === "prepare") {
    if (options.outputDirectory) await mkdir(options.outputDirectory);
    for (const entry of entries) {
      try {
        if (!builtInObservation(entry.definition))
          await resolvedDocuments(entry, options, true);
        cases.push({
          caseId: entry.caseId,
          input: entry.input.id,
          status: "prepared",
        });
      } catch (error) {
        cases.push({
          caseId: entry.caseId,
          input: entry.input.id,
          ...errorRecord(error),
        });
      }
    }
    if (selectsPublicLoad({ ...request, measurements })) {
      const { selectBlockControls } =
        await import("../performance/block-plan.mjs");
      const { resolveLoads } = await import("../performance/plan.mjs");
      const { selected, catalogue } = await selectBlockControls();
      await resolveLoads(
        selected,
        catalogue,
        options.cacheDirectory,
        true,
        options,
      );
    }
    const classpath = await admitReleasedClasspath(options, true);
    if (
      options.campaignDirectory &&
      options.envelope &&
      options.javaHome &&
      measurements.includes("performance")
    ) {
      const cache = options.javaBuildCacheDirectory;
      await mkdir(cache, { recursive: true });
      const build = await mkdtemp(join(cache, "prepare-oracle-"));
      try {
        await compileComparisonOracle(options, build, classpath);
      } finally {
        await rm(build, { recursive: true, force: true });
      }
    }
    const result = {
      schemaVersion: 1,
      action: "prepare",
      oracle: classpath.identity,
      cases,
    };
    if (options.outputDirectory)
      await publishComparisonJson(
        options.outputDirectory,
        "preparation.json",
        result,
      );
    return result;
  }
  if (environment.measurement) {
    const recorded = await verifyMeasurementStart(
      options.outputDirectory,
      environment.expectedMeasurement,
    );
    if (
      comparisonIdentity(recorded) !==
      comparisonIdentity(environment.measurement)
    )
      throw Error("The worker received a different measurement launch");
  } else {
    await mkdir(options.outputDirectory);
  }
  if (
    measurements.includes("performance") ||
    isolatedLoad?.engines.includes("js")
  )
    options.admissions = new Map();
  // Reopen a prepared campaign, or acquire the ordinary original recipient
  // once. Only independently admitted siblings participate in timed work.
  const measurementCache =
    block && !options.campaignDirectory && options.candidateDirectory
      ? options.privateCache
      : undefined;
  if (!block || !options.campaignDirectory)
    await installComparisonSubject(options, measurementCache);
  else options.privateCache ??= null;
  const candidate = await observeComparisonSubject(options, measurementCache);
  if (!candidate)
    throw new Error("An installed candidate identity is required");
  if (options.balanced)
    options.baselineSubject = await balancedBaseline(options, candidate);
  const classpath = await admitReleasedClasspath(options);
  const java = await compileComparisonOracle(
    options,
    options.outputDirectory,
    classpath,
  );
  const harnessSha256 = await captureHarnessIdentity();
  if (environment.measurement) {
    const packed = candidate.mode === "INSTALLED_CANDIDATE";
    options.measurement = {
      ...environment.measurement,
      roster: measurementRoster(entries, options),
      packed,
      toolchain: campaignToolchain(
        repository,
        environment.measurement.requestedSubject,
        packed,
      ),
    };
    if (options.balanced?.pilot)
      checkPilotHost(
        options,
        options.measurement.toolchain,
        await nativeHostObservations(options.outputDirectory),
      );
  }
  const inputs = {
    attemptId: randomUUID(),
    harnessSha256,
    measurements,
    candidate,
    oracle: java.identity,
    node: process.version,
    protocols: {
      comparison: 1,
      case: options.sourceTiming ? 2 : 1,
      worker: measurements.includes("performance") || isolatedLoad ? 4 : 3,
      ...(measurements.includes("performance") || isolatedLoad
        ? {
            managerClocks: {
              js: "process.hrtime.bigint",
              java: "System.nanoTime",
            },
          }
        : {}),
      ...(options.campaignBinding
        ? { reportCampaign: options.campaignBinding }
        : {}),
      ...(options.measurement ? { measurement: options.measurement } : {}),
      ...(options.balanced ? { balanced: options.balanced } : {}),
      ...(options.envelope ? { envelope: options.envelope } : {}),
      ...(options.sourceTiming
        ? { sourceThroughLoad: options.sourceTiming }
        : {}),
      ...(options.campaignDirectory
        ? { captureUnpairedModel: options.captureUnpairedModel === true }
        : {}),
      ...(options.jsPerformanceOnly ? { jsPerformanceOnly: true } : {}),
      ...(options.javaLoadSeries?.size
        ? { javaLoadSeries: "per-native-input" }
        : {}),
      ...(isolatedLoad ? { isolatedLoad } : {}),
      ...(options.publicReceipts ? { publicReceipts: true } : {}),
      ...(measurements.includes("performance") || isolatedLoad
        ? { performance: options.performanceProtocol }
        : {}),
      ...(process.platform === "win32" && options.memoryBudgetMiB
        ? { windowsJobMemoryMiB: options.memoryBudgetMiB }
        : {}),
      ...(options.nodeHeapMiB !== undefined
        ? { nodeHeapMiB: options.nodeHeapMiB }
        : {}),
      ...(options.javaHeapMiB ? { javaHeapMiB: options.javaHeapMiB } : {}),
    },
  };
  const executionId = comparisonIdentity(inputs);
  const attempt = {
    schemaVersion: 2,
    executionId,
    ...inputs,
    required: entries.map(({ caseId }) => caseId),
  };
  await publishComparisonJson(options.outputDirectory, "attempt.json", attempt);
  if (block)
    return prepareBlockWorkload(block, attempt, options, java, confirm);
  for (const entry of entries) {
    const directory = await initializeCase(options.outputDirectory, entry);
    let result;
    try {
      result = await observeCase(
        entry,
        options,
        directory,
        java,
        measurements,
        executionId,
      );
    } catch (error) {
      result = { caseId: entry.caseId, ...errorRecord(error) };
    }
    const receipt = await publishComparisonJson(directory, "result.json", {
      schemaVersion: 1,
      executionId,
      ...result,
    });
    const row = { input: entry.input.id, ...result, receipt };
    cases.push(options.publicReceipts ? publicCorpusRow(row) : row);
  }
  async function confirm() {
    const confirmed = await observeComparisonSubject(options, measurementCache);
    if (comparisonIdentity(confirmed) !== comparisonIdentity(candidate)) {
      throw new Error("Selected source changed during comparison");
    }
    if (options.balanced) await balancedBaseline(options, confirmed);
    if ((await captureHarnessIdentity()) !== harnessSha256) {
      throw new Error("Comparison harness changed during execution");
    }
    const confirmedClasspath = await admitReleasedClasspath(options);
    const { jdk: confirmedJdk } = comparisonJavaTools(
      options,
      options.outputDirectory,
    );
    if (
      comparisonIdentity(confirmedClasspath.identity) !==
        comparisonIdentity(classpath.identity) ||
      comparisonIdentity(confirmedJdk.identity) !==
        comparisonIdentity(java.identity.jdk)
    ) {
      throw new Error("Java oracle bytes changed during comparison");
    }
  }
  await confirm();
  const report = { schemaVersion: 2, action: "run", executionId, cases };
  await publishComparisonJson(options.outputDirectory, "report.json", report);
  return report;
}

function nodeHeapArguments(environment) {
  if (
    (process.platform === "win32" &&
      environment.measurement?.protectedJob !== false) ||
    environment.nodeHeapMiB === undefined
  )
    return [];
  return [comparisonNodeHeapFlag(environment.nodeHeapMiB)];
}

async function balancedBaseline(options, candidate) {
  if (candidate.mode !== "INSTALLED_CANDIDATE")
    throw Error("Balanced comparison requires an installed packed candidate");
  const { baseline } = options.balanced;
  if (!baseline || baseline.sourceCommit === candidate.sourceCommit) {
    if (
      baseline &&
      comparisonIdentity(candidate) !== comparisonIdentity(baseline)
    )
      throw Error("Candidate differs from the original pilot subject");
    return null;
  }
  return retainedCampaignSubject(
    options.campaignDirectory,
    baseline,
    (root, consumer) =>
      captureInstalledIdentity(
        root,
        consumer,
        options.admissions,
        options.privateCache,
      ),
  );
}

function checkPilotHost(options, toolchain, observations, recordedJdk) {
  const pilot = options.balanced?.pilot;
  if (!pilot) return;
  const host = options.campaignBinding?.host;
  const processor = observations.find(
    ({ kind }) => kind === "admission",
  )?.processor;
  if (
    !matchingPilotHost(host, pilot) ||
    comparisonIdentity(processor ?? null) !==
      comparisonIdentity(pilot.processor) ||
    toolchain?.node !== pilot.toolchain?.node ||
    toolchain?.npm !== pilot.toolchain?.npm ||
    comparisonIdentity(
      recordedJdk ??
        comparisonJavaTools(options, options.outputDirectory).jdk.identity,
    ) !== comparisonIdentity(pilot.jdk ?? null)
  )
    throw Error(
      "The confirmed process schedule requires the pilot host, affinity and toolchain",
    );
}

async function configureBalancedCampaign(request, environment) {
  const entries = balancedSelection(request, environment);
  if (!entries) return environment;
  if (request.action === "prepare") return environment;
  const transport = balancedTransport(
    entries[0],
    environment.sourceTiming?.jsTransport,
  );
  if (environment.sourceTiming)
    environment = {
      ...environment,
      sourceTiming: { ...environment.sourceTiming, jsTransport: transport },
    };
  const resolved = await resolveBalancedSchedule(
    environment,
    entries[0],
    (evidence) => replayBalancedPilot(entries, evidence),
  );
  return { ...environment, ...resolved };
}

/** A completion binds the private archive and dispatch. No samples, host
 * readings, report, estimates or caller-supplied qualification are retained. */
async function inspectBalancedBlock(output, paths, pin, previousPaths) {
  const { reopenBlock } = await import("../performance/block-owner.mjs");
  const { benchmarkPolicy, checkHarness, releasedJavaIdentity } =
    await import("../performance/plan.mjs");
  let verifiedSamples;
  const { retained, host, view } = await reopenBlock(
    paths,
    output,
    pin,
    (...args) =>
      replayBlockView(...args, (ordered) => {
        verifiedSamples = new Map(
          ordered.map((sample) => [
            sample.caseId + "/" + sample.sampleId,
            sample,
          ]),
        );
      }),
    previousPaths,
  );
  const { attempt, block, start } = retained;
  const { plan, dispatch } = block;
  const { protocols, executionId } = attempt;
  const { measurement: original } = protocols;
  const { launchId, ...selection } = start;
  assert.ok(start.packed && start.protectedJob && start.platform === "win32");
  assert.equal(attempt.candidate.sourceCommit, start.requestedSubject);
  assert.ok(protocols.reportCampaign.host);
  const { jdk, harnessDigests, ...oracle } = attempt.oracle;
  assert.ok(jdk && harnessDigests.length);
  const [candidate, java, baseline] = plan.packages;
  const checkSubject = (subject, original) => {
    assert.equal(original.mode, "INSTALLED_CANDIDATE");
    assert.equal(subject.source, "archive");
    assert.equal(subject.name, original.candidate.package.name);
    assert.equal(subject.version, original.candidate.package.version);
    assert.equal(subject.installed, original.contentSha256);
    assert.equal(subject.archive, original.tarballSha256);
  };
  checkSubject(candidate, attempt.candidate);
  assert.deepEqual(
    java,
    releasedJavaIdentity(
      { javaHeapMiB: start.requestedMemory.javaHeapMiB },
      oracle,
      jdk,
    ),
  );
  if (plan.balanced.kind === "js-js")
    checkSubject(baseline, protocols.balanced.baseline ?? attempt.candidate);
  assert.equal(attempt.harnessSha256, await currentHarnessIdentity());
  assert.equal(attempt.node, process.version);
  await checkHarness(plan);
  assert.deepEqual(await verifyMeasurementStart(output, selection), start);
  assert.ok(launchId);
  const policy = await benchmarkPolicy();
  assert.deepEqual(plan.controls, policy.controls);
  assert.deepEqual(plan.rules, policy.rules);
  assert.equal(plan.revision, policy.revision);
  assert.equal(plan.rounds, policy.rules.rounds);
  assert.equal(view.cases.length, 1);
  const [{ caseId, verdict, balanced }] = view.cases;
  assert.equal(verdict.status, "passed");
  assert.equal(balanced.caseId, caseId);
  assert.ok(["pilot", "confirmation"].includes(balanced.mode));
  assert.equal(balanced.mode, plan.balanced.mode);
  assert.notEqual(balanced.analysis.status, "incomplete");
  assert.equal(view.receipt.telemetry, host.sha256);
  // replayBlockView already matched every native receipt to the exact
  // restored sample. Assess those same worker windows against the host seal.
  const measurement = await verifyMeasuredWorkers(
    output,
    executionId,
    original,
    host,
    verifiedSamples,
    verdict.status === "passed",
  );
  assert.equal(measurement.completedWorkers, original.roster.length);
  assert.ok(["timing-review", "diagnostic"].includes(measurement.status));
  if (balanced.mode === "confirmation") {
    assert.equal(plan.pilot, protocols.balanced.pilot.executionId);
    checkPilotHost(
      {
        balanced: protocols.balanced,
        campaignBinding: protocols.reportCampaign,
      },
      original.toolchain,
      host.original.observations,
      attempt.oracle.jdk,
    );
  }
  const controlsPassed =
    view.control.status === "pass" && view.issues.length === 0;
  const decision =
    balanced.mode === "pilot"
      ? balancedConfirmation(
          attempt,
          measurement,
          balanced.analysis.pilot,
          controlsPassed,
        )
      : null;
  const completion = frozenSnapshot({
    schemaVersion: 1,
    protocol: "comparison-load/1",
    mode: balanced.mode,
    caseId,
    executionId,
    attemptName: start.attemptName,
    campaign: dispatch.campaign,
    attempt: dispatch.attempt,
    roster: dispatch.roster,
    previous: previousPaths.map((path) => basename(path, ".jsonl")),
    predecessor: dispatch.predecessor,
    follows: dispatch.follows,
    launch: dispatch.launch,
    pin,
    verification: comparisonIdentity({
      measurement,
      balanced,
      verdict,
      controls: view.control,
      issues: view.issues,
    }),
    selection: decision?.balanced
      ? comparisonIdentity(decision.balanced)
      : null,
  });
  return { completion, retained, decision };
}

/** Called by the private owner after archive, with the original invocation.
 * A confirmation must replay the pilot too, including a non-default clock
 * and its own control policy. No implicit attempt or directory selection. */
export async function completeBalancedBlock(
  request,
  environment,
  paths,
  pin,
  previousPaths = [],
) {
  const input = frozenSnapshot({
    request,
    environment,
    paths,
    pin,
    previousPaths,
  });
  const { selectBlock } = await import("../performance/block-plan.mjs");
  const selected = await selectBlock(
    input.request,
    input.environment,
    replayBalancedPilot,
  );
  const { output, name } = comparisonCampaignPaths(
    selected.environment,
    repository,
  );
  assert.ok(name && selected.expectedMeasurement.protectedJob);
  const { completion, retained } = await inspectBalancedBlock(
    output,
    input.paths,
    input.pin,
    input.previousPaths,
  );
  const { launchId, ...original } = retained.start;
  assert.ok(launchId);
  assert.ok(
    jsonEquals(
      original,
      JSON.parse(JSON.stringify(selected.expectedMeasurement)),
    ),
  );
  assert.ok(
    jsonEquals(
      retained.attempt.protocols.balanced,
      selected.environment.balanced,
    ),
  );
  assert.equal(completion.attemptName, name);
  assert.equal(completion.caseId, selected.entries[0].caseId);
  const directory = dirname(input.paths[0]);
  for (const path of [...input.paths, ...input.previousPaths])
    assert.equal(dirname(path), directory);
  const receipt = await publishComparisonJson(
    output,
    "block-completion.json",
    completion.mode === "confirmation"
      ? { ...completion, pilotReceipt: input.environment.blockPilot.receipt }
      : completion,
  );
  return frozenSnapshot({ directory, receipt });
}

async function replayCompletedPilot(
  entry,
  { output, attempt, saved, directory },
) {
  const paths = (ids) =>
    ids.map((id) => {
      assert.match(id, /^\d{8}T\d{6}Z-[a-f0-9]{8}$/u);
      return join(directory, id + ".jsonl");
    });
  const { completion, retained, decision } = await inspectBalancedBlock(
    output,
    paths(saved.roster),
    saved.pin,
    paths(saved.previous),
  );
  assert.ok(jsonEquals(saved, completion), "Changed pilot completion");
  assert.equal(completion.mode, "pilot");
  assert.deepEqual(retained.attempt, attempt);
  assert.ok(jsonEquals(retained.entries[0].definition, entry.definition));
  return decision;
}

async function replayBalancedPilot(entries, evidence) {
  if (evidence.saved) return replayCompletedPilot(entries[0], evidence);
  const { caseId } = entries[0];
  const { attempt, proof, output, report } = evidence;
  const { executionId } = attempt;
  const retained = proof.balanced;
  const originalPlan = attempt.protocols.balanced.plan;
  const original = attempt.protocols.measurement;
  const casePath = join(output, caseId);
  const caseRow = report.cases?.find((row) => row.caseId === caseId);
  const result = await readEvidence(
    casePath,
    caseRow?.receipt,
    "result.json",
    caseId,
    attempt.executionId,
  );
  const performance = await readEvidence(
    casePath,
    result.performance,
    "performance.json",
    caseId,
    attempt.executionId,
  );
  const analysis = analyzeBalancedLoads(
    originalPlan,
    performance.balanced.samples,
  );
  const sealed = await readJson(join(output, "measurement-host.json"));
  const samples = new Map(
    performance.balanced.samples.map((sample) => [
      caseId + "/" + sample.sampleId,
      sample,
    ]),
  );
  const nativeSeries = planJavaLoadSeries(entries).get(caseId);
  const legacy = await verifiedLoadSamples(
    performance,
    nativeSeries,
    output,
    executionId,
    attempt.protocols.performance,
  );
  const source = performance.sourceThroughLoad;
  const expectedSource = attempt.protocols.sourceThroughLoad;
  if (
    comparisonIdentity(source?.protocol ?? null) !==
      comparisonIdentity(expectedSource ?? null) ||
    (source &&
      nativeSeries &&
      comparisonIdentity(nativeSeries.source?.protocol ?? null) !==
        comparisonIdentity(expectedSource))
  )
    throw Error("The verified pilot is missing its original source clock");
  const sourceSamples =
    source &&
    (nativeSeries
      ? { js: source.samples.js, java: nativeSeries.source?.samples }
      : source.samples);
  for (const pair of [legacy, sourceSamples].filter(Boolean))
    for (const series of Object.values(pair)) {
      if (!Array.isArray(series?.cold) || !series.warm)
        throw Error("The verified pilot is missing original workers");
      const { cold, warm } = series;
      for (const sample of [...cold, warm])
        samples.set(sample.caseId + "/" + sample.sampleId, sample);
    }
  if (
    samples.size !== original.roster.length ||
    original.roster.some(
      (slot) => !samples.has(slot.caseId + "/" + slot.sampleId),
    )
  )
    throw Error("The verified pilot is missing original workers");
  const measurement = await verifyMeasuredWorkers(
    output,
    attempt.executionId,
    original,
    sealed,
    samples,
    result.status === "passed",
  );
  if (
    report.executionId !== attempt.executionId ||
    report.measurementHostSha256 !== sealed.sha256 ||
    sealed.original.launch !== "exited" ||
    result.status !== "passed" ||
    comparisonIdentity(await nativeHostObservations(output)) !==
      comparisonIdentity(sealed.original.observations) ||
    comparisonIdentity(analysis) !== comparisonIdentity(retained.analysis) ||
    comparisonIdentity(measurement) !== comparisonIdentity(proof.measurement) ||
    measurement.completedWorkers !== original.roster.length
  )
    throw Error(
      "The pilot decisions differ from their worker and host originals",
    );
  return analysis.pilot;
}

/** Both scheduled entry points share dispatch. Historical verify stays separate. */
export async function runBlockCampaign(request, environment, directory) {
  return runComparisonBlock(request, environment, true, directory);
}

export async function runStandaloneBlock(request, environment, directory) {
  return runComparisonBlock(request, environment, false, directory);
}

async function runComparisonBlock(
  request,
  environment,
  requireCampaign,
  directory,
) {
  if (usesJavaRdfLoad(request, environment))
    ({ request, environment } = snapshotCampaign(request, environment));
  else ({ request, environment } = structuredClone({ request, environment }));
  assert.equal(
    Boolean(measuresCampaign(request, environment)),
    requireCampaign,
  );
  const { defaultRunDirectory } = await import("../performance/records.mjs");
  if (directory === undefined) directory = defaultRunDirectory(homedir());
  assert.ok(isAbsolute(directory), "Expected absolute run directory");
  if (
    !requireCampaign &&
    !environment.candidateDirectory &&
    environment.registryVersion === undefined
  )
    throw Error(
      "For signed SOURCE use schedule --test comparison-load --suite paired-corpus --attempt NAME --subject-commit COMMIT. Standalone loads require --candidate or --registry-version",
    );
  if (environment.memoryGuard === false || process.platform !== "win32")
    throw Error("Comparison loads require the protected Windows Job");
  for (const key of [
    "campaignCandidate",
    "campaignRuntime",
    "packageDirectory",
    "admissions",
  ])
    assert.equal(environment[key], undefined, "Unexpected " + key);
  environment.localSeeds = [...(environment.localSeeds ?? [])];
  const invocation = JSON.parse(JSON.stringify({ request, environment }));
  assert.equal(
    usesJavaRdfLoad(invocation.request, invocation.environment),
    usesJavaRdfLoad(request, environment),
  );
  const { measurementMethod } = await import("../performance/plan.mjs");
  const method = await measurementMethod();
  const { selectBlock } = await import("../performance/block-plan.mjs");
  const selection = await selectBlock(
    invocation.request,
    invocation.environment,
    replayBalancedPilot,
  );
  if (selection.pilotClosure)
    return frozenSnapshot({
      status: selection.pilotClosure.pilot.status,
      evidence: selection.pilotClosure,
      completion: invocation.environment.blockPilot,
    });
  const { expectedMeasurement, campaign, mode } = selection;
  assert.equal(campaign, requireCampaign);
  if (campaign) assert.ok(mode === "SOURCE" || mode === "INSTALLED_CANDIDATE");
  else {
    assert.ok(isAbsolute(invocation.environment.outputDirectory ?? ""));
    if (mode === "PUBLIC_REGISTRY") {
      assertRegistryQualificationOutputDirectory(
        invocation.environment.outputDirectory,
      );
    } else {
      assert.equal(mode, "INSTALLED_CANDIDATE");
      assert.ok(
        invocation.environment.offline === true &&
          invocation.environment.privateCache,
        "Expected an offline candidate and private comparison cache",
      );
    }
  }
  assert.ok(expectedMeasurement.protectedJob);
  if (invocation.environment.privateCache !== undefined) {
    const cache = invocation.environment.privateCache;
    assert.ok(
      isAbsolute(cache) && (await realpath(cache)) === cache,
      "Expected an explicit physical private cache",
    );
  }
  return runMeasuredCampaign(
    selection.request,
    { ...selection.environment, expectedMeasurement },
    { invocation, selection, directory, method },
  );
}

/** Reopen only against the pin returned to the owner, never one discovered
 * in the attempt directory. No installation or worker is needed. */
export async function reopenProtectedBlock(
  paths,
  output,
  pin,
  previousPaths = [],
) {
  const { reopenBlock } = await import("../performance/block-owner.mjs");
  const { view } = await reopenBlock(
    paths,
    output,
    pin,
    replayBlockView,
    previousPaths,
  );
  return view;
}

async function measureProtectedBlock(request, environment, output, owner) {
  const { invocation, selection, directory, method } = owner;
  const { admitBlock } = await import("../performance/block-plan.mjs");
  const { protectedHandoff, checkLaunchReceipts, archiveBlock } =
    await import("../performance/block-owner.mjs");
  const { readBlock } = await import("../performance/block-reader.mjs");
  const { resolveLoads } = await import("../performance/plan.mjs");
  const { blockRoles, newRunId } = await import("../performance/records.mjs");
  const { measureBlock } = await import("../performance/runner.mjs");
  const { workspace } = comparisonCampaignPaths(environment, repository);
  const controls = await resolveLoads(
    selection.selected,
    selection.catalogue,
    environment.cacheDirectory ?? join(workspace, "cache"),
    false,
    environment,
  );
  const start = environment.measurement;
  const roles = blockRoles({
    engine: request.jsPerformanceOnly ? "javascript" : "mixed",
    balanced: environment.balanced?.plan,
  });
  const dispatch = {
    campaign: newRunId(),
    attempt: 1,
    follows: null,
    predecessor: null,
    launch: comparisonIdentity(start),
    roster: roles.map(() => newRunId()),
  };
  await mkdir(directory, { recursive: true });
  const root = await mkdtemp(join(await realpath(tmpdir()), "owlapi-block-"));
  let keepScratch = false;
  try {
    let scratch = root;
    if (selection.mode === "SOURCE") {
      scratch = [join(root, "arm-0"), join(root, "arm-1")];
      for (const path of scratch) await mkdir(path);
    }
    const input = {
      ...invocation,
      method,
      controls,
      scratch,
      dispatch,
      directory,
      start,
      seed: randomBytes(4).toString("hex"),
    };
    let evidence;
    let registryMetadata;
    const handoff = protectedHandoff(
      input,
      output,
      async (block) => {
        if (selection.mode === "PUBLIC_REGISTRY") {
          registryMetadata = await fetchRegistryMetadata(
            environment.registryVersion,
          );
          block.registryMetadata = structuredClone(registryMetadata);
        }
        return runWindowsComparisonJob(
          request,
          environment,
          fileURLToPath(import.meta.url),
          block,
        );
      },
      nativeHostObservations,
      async (retained, { pins, samples, manifestSha256, javaPins }) => {
        const original = await campaignEnvironment(
          { ...request, action: "verify" },
          environment,
          repository,
        );
        const acquisition = blockAcquisition(
          { ...original, registryMetadata },
          manifestSha256,
        );
        assert.ok(jsonEquals(retained.acquisition, acquisition));
        const verification = {
          ...original,
          registryMetadata,
          packageDirectory: repository,
          admissions: new Map(),
          privateCache: original.privateCache ?? null,
        };
        const candidate = await observeComparisonSubject(
          verification,
          selection.campaign ? undefined : original.privateCache,
        );
        assert.ok(jsonEquals(candidate, retained.attempt.candidate));
        if (original.balanced) await balancedBaseline(verification, candidate);
        assert.ok(Array.isArray(pins), "Missing retained semantic pins");
        const owners = blockOwners();
        const admitted = await admitBlock(retained, owners, pins);
        const launches = await checkLaunchReceipts(
          output,
          retained,
          samples,
          blockLaunchReceipt,
        );
        await admitted.verify();
        const { block } = admitted;
        const { blockDispatch } = await import("../performance/records.mjs");
        let javaEvidence;
        if (block.plan.comparisonMemory && block.plan.engine === "mixed")
          javaEvidence = {
            jdk: retained.attempt.oracle.jdk,
            javaVmName: admitted.javaVmName,
            pins: javaPins,
          };
        else assert.equal(javaPins?.length ?? 0, 0);
        const jvm = await reopenLoadJvms(
          output,
          blockDispatch(block.plan, block.cases),
          samples,
          block.plan.comparisonMemory,
          javaEvidence,
        );
        evidence = {
          // Preserve explicit intent from the independent invocation checked
          // by verifyBlockLaunch. Never infer it from normalized Job limits.
          requestedEnvelope: invocation.environment.envelopeName,
          javaEvidence,
          output,
          start,
          attempt: retained.attempt,
          block: admitted.block,
          samples,
          pins,
          manifestSha256,
          entries: selection.entries,
          launches,
        };
        return { block, samples, jvm, previous: [] };
      },
    );
    const paths = await measureBlock({
      request,
      settings: invocation.environment,
      environment,
      output,
      ...handoff,
    });
    keepScratch = true;
    const pin = await archiveBlock(paths, evidence, {
      readBlock,
      readLegacyBlockView: replayBlockView,
    });
    const mode = selection.environment.balanced?.plan.mode;
    const completion = ["pilot", "confirmation"].includes(mode)
      ? await completeBalancedBlock(
          invocation.request,
          invocation.environment,
          paths,
          pin,
        )
      : undefined;
    keepScratch = false;
    return {
      ...(completion && { completion }),
      campaign: dispatch.campaign,
      output,
      pin,
      runs: paths,
      status: "verification-required",
    };
  } catch (error) {
    // Keep staging on an uncertain drain or a failed archive. The original
    // sealed runs and private attempt files remain in their own directories.
    keepScratch ||= error instanceof ControllerDrainError;
    throw error;
  } finally {
    if (!keepScratch) await rm(root, { recursive: true, force: true });
  }
}

/** Keep the host window reserved through launcher settlement and evidence capture. */
async function runMeasuredCampaign(request, environment, owner) {
  const { output } = comparisonCampaignPaths(environment, repository);
  if (!output || !isAbsolute(output))
    throw Error(
      "A measurement campaign requires an absolute attempt directory",
    );
  const early = environment.expectedMeasurement;
  const measurement = { ...early, launchId: randomUUID() };
  return withComparisonHostLock(async () => {
    const { preflightRuns } = await import("../performance/records.mjs");
    preflightRuns(owner.directory);
    await mkdir(dirname(output), { recursive: true });
    await mkdir(output);
    await publishComparisonJson(output, "measurement-start.json", {
      plan: measurement,
      sha256: comparisonIdentity(measurement),
    });
    const options = {
      ...environment,
      measurement,
      ...(owner.selection.campaign && {
        campaignRevision: early.requestedSubject,
      }),
      measurementHostPath: join(output, "host-observations.jsonl"),
    };
    return measureProtectedBlock(request, options, output, owner);
  });
}

function measuresPublicLoad(request) {
  return request.action === "run" && selectsPublicLoad(request);
}

function selectsPublicLoad(request) {
  return (
    !request.loadOnly &&
    request.measurements?.includes("performance") &&
    ![
      "api-benchmarks",
      "api-semantics",
      "io-admission",
      "format-performance",
      "rdfxml-corpus",
      "release-semantics",
    ].some((name) => name === request.suite || name === request.scenario) &&
    !isReferenceCapture(request.suite)
  );
}

/** Run the same plan, workers and report protocol from CLI and programmatic callers. */
export async function runComparison(request, environment = {}, directory) {
  if (request.loadOnly && request.action === "run")
    return isolatedCommand(request, environment, directory);
  const grouped =
    request.suite === "api-benchmarks" || request.scenario === "api-benchmarks";
  if (grouped && request.action === "run") {
    const { runLinkedComparison } =
      await import("../performance/batch-links.mjs");
    return runLinkedComparison(
      request,
      environment,
      repository,
      runComparisonBatch,
    );
  }
  if (grouped && request.action === "verify") {
    const { originalMemoryOptions } =
      await import("../performance/batch-links.mjs");
    environment = {
      ...environment,
      [originalMemory]: originalMemoryOptions(environment),
    };
    request = { ...request, suite: request.suite ?? request.scenario };
  }
  // The performance command must own the only lock and Windows Job.
  if (
    request.action === "run" &&
    (request.suite === "format-performance" ||
      request.scenario === "format-performance")
  )
    return runFormatPerformance(request, environment, repository);
  const javaRdfLoad = usesJavaRdfLoad(request, environment);
  if (javaRdfLoad) {
    ({ request, environment } = snapshotCampaign(request, environment));
    if (
      environment.balanced !== undefined ||
      environment.pilotClosure !== undefined
    )
      throw Error(
        "javaRdfLoad resolves balanced selections from campaign controls",
      );
    environment.localSeeds = new Map(environment.localSeeds);
  }
  const measured = measuresCampaign(request, environment);
  if (measuresPublicLoad(request))
    return measured
      ? runBlockCampaign(request, environment, directory)
      : runStandaloneBlock(request, environment, directory);
  if (!measured && environment.backgroundCpuLimit !== undefined)
    throw Error("Background CPU limit requires a paired-corpus measurement");
  if (measured)
    environment = {
      ...environment,
      backgroundCpuLimit: normalizeBackgroundCpuLimit(
        environment.backgroundCpuLimit,
      ),
    };
  if (
    environment.loadClock &&
    !["manager-load", "source-through-load"].includes(environment.loadClock)
  )
    throw Error("Select the manager-load or source-through-load clock");
  if (environment.loadClock === "source-through-load") {
    environment = {
      ...environment,
      sourceTiming: sourceProtocol(request, environment),
    };
  }
  if (environment.envelopeName || environment.balancedKind) {
    const inputs =
      grouped && request.action === "verify"
        ? [request.input ?? []].flat()
        : comparisonCases(request, environment.catalogue).map(
            ({ input }) => input.id,
          );
    environment = await selectComparisonEnvelope(environment, inputs);
  }
  environment = await configureBalancedCampaign(request, environment);
  if (environment.pilotClosure) {
    const { output } = comparisonCampaignPaths(environment, repository);
    if (!output) throw Error("Select an attempt for the closed experiment");
    const evidence = { schemaVersion: 1, ...environment.pilotClosure };
    if (
      request.action !== "verify" ||
      comparisonIdentity(evidence) !==
        comparisonIdentity(
          await readJson(join(output, "balanced-closure.json")),
        )
    )
      throw Error(
        "The closure does not match the independently verified pilot",
      );
    return { action: request.action, status: evidence.pilot.status, evidence };
  }
  if (measured) {
    environment = {
      ...environment,
      expectedMeasurement: earlyMeasurementPlan(request, environment),
    };
    if (request.action === "verify" || request.action === "prepare")
      return withComparisonHostProducerLock(() =>
        request.action === "prepare" && javaRdfLoad
          ? runWindowsComparisonJob(
              request,
              environment,
              fileURLToPath(import.meta.url),
            )
          : executeComparison(request, environment),
      );
  }
  if (environment.memoryGuard === false) {
    return executeComparison(request, {
      ...environment,
      memoryBudgetMiB: undefined,
      nodeHeapMiB:
        request.loadOnly && process.platform !== "win32"
          ? environment.nodeHeapMiB
          : undefined,
    });
  }
  if (process.platform === "win32" && request.action === "run") {
    return runWindowsComparisonJob(
      request,
      environment,
      fileURLToPath(import.meta.url),
    );
  }
  return executeComparison(request, environment);
}

const optionNames = [
  "suite",
  "scenario",
  "profile",
  "parsing-mode",
  "imports",
  "measure",
  "format",
  "cache",
  "output",
  "java-home",
  "java-selection",
  "load-engine",
  "source-transport",
  "load-clock",
  "maven-directory",
  "classpath-file",
  "reference-checkout",
  "reference-distribution",
  "java-build-cache",
  "candidate",
  "campaign",
  "attempt",
  "subject-commit",
  "consumer-lock",
  "registry-version",
  "java-xml",
  "java-turtle",
  "cold-samples",
  "repetitions",
  "warmups",
  "benchmark-mode",
  "java-baseline",
  "syntax-count",
  "import-closure-count",
  "corpus-receipts",
  "corpus-artifacts",
  "shard",
  "memory-budget-mib",
  "node-heap-mib",
  "java-heap-mib",
  "envelope",
  "background-cpu-limit",
  "balanced",
  "balanced-blocks",
  "pilot-attempt",
  "minimum-log-effect",
  "maximum-blocks",
  "reuse-observations",
  "private-cache",
  "block-pilot",
];
// Parse the original argv intact. Removing a selector first could supply a
// missing value to the preceding option from the other side of --test.
function strictComparisonArguments(args, options, expected) {
  const parsed = parseArgs({
    args,
    tokens: true,
    options: expected ? { ...options, test: { type: "string" } } : options,
  });
  if (expected) {
    if (parsed.tokens.filter(({ name }) => name === "test").length > 1)
      throw Error("Duplicate --test");
    if (parsed.values.test !== expected)
      throw Error("Expected --test " + expected);
  }
  return parsed;
}

function parseComparisonArguments([action, ...args], expected) {
  const { values, tokens } = strictComparisonArguments(
    args,
    {
      ...(expected && { directory: { type: "string" } }),
      ...Object.fromEntries(
        optionNames.map((name) => [name, { type: "string" }]),
      ),
      input: { type: "string", multiple: true },
      seed: { type: "string", multiple: true },
      "load-only": { type: "boolean" },
      "js-performance-only": { type: "boolean" },
      packed: { type: "boolean" },
      "capture-unpaired-model": { type: "boolean" },
      "native-observations": { type: "boolean" },
      "materialize-axioms": { type: "boolean" },
      "allocation-profile": { type: "boolean" },
      offline: { type: "boolean" },
      "no-memory-guard": { type: "boolean" },
      "reserved-host": { type: "boolean" },
      "balanced-pilot": { type: "boolean" },
    },
    expected,
  );
  const seen = new Set();
  for (const { name, value } of tokens) {
    if (value === "") throw Error("Empty --" + name);
    if (seen.has(name) && !["seed", "input"].includes(name))
      throw Error("Duplicate --" + name);
    seen.add(name);
  }
  if (
    values["block-pilot"] !== undefined &&
    (action !== "run" || !values["pilot-attempt"])
  )
    throw Error("--block-pilot requires a confirmation with --pilot-attempt");
  const localSeeds = new Map();
  for (const seed of values.seed ?? []) {
    const separator = seed.indexOf("=");
    const id = seed.slice(0, separator);
    if (separator < 1 || localSeeds.has(id))
      throw new Error("Use one --seed ID=PATH per input");
    localSeeds.set(id, resolve(seed.slice(separator + 1)));
  }
  return [
    {
      action,
      loadOnly: values["load-only"],
      jsPerformanceOnly: values["js-performance-only"],
      materializeAxioms: values["materialize-axioms"],
      allocationProfile: values["allocation-profile"],
      loadEngine: values["load-engine"],
      sourceTransport: values["source-transport"],
      input: values.input,
      suite: values.suite,
      scenario: values.scenario,
      profile: values.profile,
      parsingMode: values["parsing-mode"],
      imports: values.imports,
      javaXml: values["java-xml"],
      javaTurtle: values["java-turtle"],
      format: values.format,
      measurements: values.measure?.split(","),
      shard: values.shard,
    },
    {
      localSeeds,
      cacheDirectory: values.cache,
      privateCache: values["private-cache"],
      ...(values["block-pilot"] !== undefined && {
        blockPilot: JSON.parse(values["block-pilot"]),
      }),
      outputDirectory: values.output,
      javaHome: values["java-home"] ?? process.env.JAVA_HOME,
      javaSelection: values["java-selection"],
      mavenDirectory: values["maven-directory"],
      classpathFile: values["classpath-file"],
      referenceCheckout: values["reference-checkout"],
      referenceDistribution: values["reference-distribution"],
      javaBuildCacheDirectory: values["java-build-cache"],
      candidateDirectory: values.candidate,
      campaignDirectory: values.campaign,
      campaignAttempt: values.attempt,
      campaignPacked: values.packed,
      captureUnpairedModel: values["capture-unpaired-model"],
      nativeObservations: values["native-observations"],
      campaignRevision: values["subject-commit"],
      campaignLock: values["consumer-lock"],
      registryVersion: values["registry-version"],
      offline: values.offline,
      reservedHost: values["reserved-host"],
      backgroundCpuLimit: values["background-cpu-limit"],
      loadClock: values["load-clock"],
      envelopeName: values.envelope,
      balancedKind: values.balanced,
      balancedPilot: values["balanced-pilot"],
      pilotAttempt: values["pilot-attempt"],
      balancedBlocks:
        values["balanced-blocks"] === undefined
          ? undefined
          : Number(values["balanced-blocks"]),
      minimumLogEffect:
        values["minimum-log-effect"] === undefined
          ? undefined
          : Number(values["minimum-log-effect"]),
      maximumBlocks:
        values["maximum-blocks"] === undefined
          ? undefined
          : Number(values["maximum-blocks"]),
      benchmarkMode: values["benchmark-mode"],
      javaBaselinePath: values["java-baseline"],
      corpusReceipts: values["corpus-receipts"],
      corpusArtifacts: values["corpus-artifacts"],
      memoryGuard: values["no-memory-guard"] ? false : undefined,
      memoryBudgetMiB:
        values["memory-budget-mib"] === undefined
          ? undefined
          : Number(values["memory-budget-mib"]),
      nodeHeapMiB:
        values["node-heap-mib"] === undefined
          ? undefined
          : Number(values["node-heap-mib"]),
      javaHeapMiB:
        values["java-heap-mib"] === undefined
          ? undefined
          : Number(values["java-heap-mib"]),
      reuseObservations: values["reuse-observations"],
      benchmarkParameters: Object.fromEntries(
        [
          ["syntaxCount", "syntax-count"],
          ["importClosureCount", "import-closure-count"],
          ["warmupCount", "warmups"],
          ["runCount", "repetitions"],
        ]
          .filter(([, option]) => values[option] !== undefined)
          .map(([name, option]) => [name, Number(values[option])]),
      ),
      performanceProtocol: Object.fromEntries(
        [
          ["coldSamples", "cold-samples"],
          ["warmups", "warmups"],
          ["repetitions", "repetitions"],
        ]
          .filter(([, option]) => values[option] !== undefined)
          .map(([name, option]) => [name, Number(values[option])]),
      ),
    },
    ...(expected ? [values.directory] : []),
  ];
}

function verificationRoster(args, expected) {
  const isolated = expected === "isolated-load";
  const scalar = { type: "string" };
  const repeated = { ...scalar, multiple: true };
  const { values, tokens } = strictComparisonArguments(
    args,
    {
      output: scalar,
      pin: scalar,
      run: repeated,
      ...(!isolated && { previous: repeated }),
    },
    expected,
  );
  const { output, pin, run = [], previous = [] } = values;
  for (const key of ["output", "pin"])
    if (tokens.filter(({ name }) => name === key).length !== 1)
      throw Error("Expected one --" + key);
  const files = [...run, ...previous];
  if (
    !isAbsolute(output) ||
    run.length < (isolated ? 1 : 2) ||
    run.length > (isolated ? 2 : 4) ||
    (previous.length && previous.length !== run.length) ||
    !files.every(isAbsolute) ||
    new Set(files).size !== files.length
  )
    throw Error("Expected absolute output and complete ordered run roster");
  return { output, pin, run, previous };
}

/** Use the original comparison selectors for direct and strict-first loads.
 * Replay only the operator's ordered roster and independently retained pin.
 * A local view cannot grant qualification or pilot eligibility. */
export async function comparisonLoadCommand(command, args) {
  if (command === "verify") {
    const { run, output, pin, previous } = verificationRoster(
      args,
      "comparison-load",
    );
    return reopenProtectedBlock(run, output, JSON.parse(pin), previous);
  }
  if (!["measure", "schedule"].includes(command))
    throw Error("Use measure, schedule or verify for comparison-load");
  const [request, environment, directory] = parseComparisonArguments(
    ["run", ...args],
    "comparison-load",
  );
  request.measurements ??= ["structure", "behavior", "performance"];
  if (!measuresPublicLoad(request))
    throw Error("Expected a public comparison load with performance");
  if (
    Boolean(measuresCampaign(request, environment)) !==
    (command === "schedule")
  )
    throw Error(
      "Use schedule with a paired-corpus campaign and measure without one",
    );
  return runComparison(request, environment, directory);
}

async function isolatedCommand(request, environment, directory) {
  assertIsolatedRoute(request);
  const {
    candidateDirectory,
    registryVersion,
    campaignRevision,
    privateCache,
    benchmarkParameters,
    ...settings
  } = environment;
  // The comparison parser mirrors warmups and repetitions into the API
  // benchmark defaults. Only their isolated protocol values are meaningful.
  for (const [name, value] of Object.entries(benchmarkParameters ?? {})) {
    const key = { warmupCount: "warmups", runCount: "repetitions" }[name];
    assert.ok(key && settings.performanceProtocol?.[key] === value);
  }
  if (settings.memoryGuard === false)
    throw Error("Isolated load measurements require the Windows memory job");
  const js = request.loadEngine !== "java";
  const count = [candidateDirectory, registryVersion, campaignRevision].filter(
    (value) => value !== undefined,
  ).length;
  if (count !== Number(js))
    throw Error(
      js
        ? "Select one --candidate, --registry-version or signed --subject-commit"
        : "Java-only isolated loads take no JavaScript subject",
    );
  let coordinate = null;
  if (candidateDirectory !== undefined) {
    if (
      !settings.offline ||
      !isAbsolute(candidateDirectory) ||
      !privateCache ||
      !isAbsolute(privateCache)
    )
      throw Error("Use --offline and absolute --candidate and --private-cache");
    coordinate = {
      source: "candidate",
      root: candidateDirectory,
      privateCache,
    };
  } else {
    if (privateCache !== undefined)
      throw Error("--private-cache requires --candidate");
    if (registryVersion !== undefined) {
      assert.equal(
        registryVersion,
        PACKAGE_VERSION,
        "Expected exact public package version",
      );
      if (settings.offline)
        throw Error("Registry acquisition requires metadata access");
      assert.ok(isAbsolute(settings.outputDirectory ?? ""));
      assertRegistryQualificationOutputDirectory(settings.outputDirectory);
      coordinate = {
        source: "npm",
        name: PACKAGE_NAME,
        version: registryVersion,
      };
    }
    if (campaignRevision !== undefined)
      coordinate = { source: "signed-source", commit: campaignRevision };
  }
  return measureProtectedIsolated(request, settings, coordinate, directory);
}

export async function isolatedLoadCommand(command, args) {
  if (command === "measure") {
    const [request, environment, directory] = parseComparisonArguments(
      ["run", "--load-only", ...args],
      "isolated-load",
    );
    return isolatedCommand(request, environment, directory);
  }
  if (command !== "verify")
    throw Error("Isolated loads support measure and verify only");
  const { run, output, pin } = verificationRoster(args, "isolated-load");
  const { reopenIsolated } = await import("../performance/isolated-trial.mjs");
  const { start, executionId, samples } = await reopenIsolated(
    output,
    run,
    pin,
    blockLaunchReceipt,
  );
  return {
    executionId,
    paths: run,
    cases: isolatedOutcomes(start, executionId, samples),
    pin,
  };
}

/** Private comparison process entry. */
export async function runComparisonWorker(mode, path) {
  const { request, environment, block } = await readJson(path);
  if (
    request.action === "run" &&
    request.loadOnly &&
    block?.kind !== "isolated-load/1"
  )
    throw Error("Isolated timing requires a protected isolated block");
  if (block === undefined && measuresPublicLoad(request))
    throw Error("Public timing requires a comparison block");
  if (mode === "--node-heap-comparison") {
    if (
      process.platform === "win32" ||
      request.action !== "run" ||
      request.suite !== "api-benchmarks" ||
      !process.execArgv.includes(nodeHeapArguments(environment)[0])
    )
      throw Error("The API comparison requires its requested Node heap");
  } else if (
    process.platform !== "win32" ||
    process.env.OWLAPI_COMPARISON_JOB_MIB !==
      String(environment.memoryBudgetMiB) ||
    process.env.OWLAPI_COMPARISON_NODE_HEAP_MIB !==
      String(environment.nodeHeapMiB) ||
    (request.action !== "run" && mode !== "--protected-java-rdf-load")
  ) {
    throw new Error(
      "A Windows memory job is required for the comparison worker",
    );
  }
  const guarded = mode === "--protected-java-rdf-load";
  if (guarded !== usesJavaRdfLoad(request, environment))
    throw Error(
      "The native javaRdfLoad switch must match the selected campaign",
    );
  if (guarded) {
    if (
      environment.measurementHostPath !==
      process.env.OWLAPI_COMPARISON_HOST_PATH
    )
      throw Error(
        "The javaRdfLoad Job requires the selected host observation path",
      );
    await assertJavaRdfLoadJob(request, environment);
  }
  environment.localSeeds = new Map(environment.localSeeds);
  const publish = (result) =>
    publishComparisonJson(dirname(path), "result.json", result);
  if (block?.kind === "isolated-load/1") {
    assert.equal(mode, "--protected-comparison");
    return protectedIsolatedWorker(block, request, environment, publish);
  }
  if (block !== undefined) {
    assert.ok(mode !== "--node-heap-comparison");
    const { verifyBlockLaunch } = await import("../performance/block-host.mjs");
    const { output } = comparisonCampaignPaths(environment, repository);
    await verifyBlockLaunch({
      request,
      settings: block.environment,
      environment,
      output,
    });
    assert.deepEqual(block.request, request);
    assert.deepEqual(block.start, environment.measurement);
    assert.equal(block.dispatch.launch, comparisonIdentity(block.start));
    assert.equal(usesJavaRdfLoad(block.request, block.environment), guarded);
    await runProtectedBlock(block, publish);
  } else await publish(await executeComparison(request, environment));
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    if (
      [
        "--protected-java-rdf-load",
        "--protected-comparison",
        "--node-heap-comparison",
      ].includes(process.argv[2])
    ) {
      await runComparisonWorker(process.argv[2], process.argv[3]);
    } else {
      const result = await runComparison(
        ...parseComparisonArguments(process.argv.slice(2)),
      );
      process.stdout.write(JSON.stringify(result) + "\n");
      if (
        result.status === "incomplete" ||
        result.cases?.some(
          ({ status }) =>
            status &&
            ![
              "passed",
              "prepared",
              "diagnostic-only",
              "observed",
              "qualified",
            ].includes(status),
        )
      ) {
        process.exitCode = 1;
      }
    }
  } catch (error) {
    process.stderr.write(error.message + "\n");
    process.exitCode = 2;
  }
}
