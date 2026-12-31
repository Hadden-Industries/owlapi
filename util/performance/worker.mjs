/** One isolated outcome, cold memory sample, or cold/warm pair (DEC-171). */
import { readFileSync, realpathSync } from "node:fs";
import nodeModule, { syncBuiltinESMExports } from "node:module";
import { relative, sep } from "node:path";
import { setImmediate } from "node:timers/promises";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  installOfflineFetch,
  isManagerProfileMismatch,
  prepareComparisonLoad,
} from "../owlapi-reference/comparison-load.mjs";
import {
  performanceWorkerReporter,
  readSourceLoadTrial,
} from "../owlapi-reference/comparison-performance.mjs";
import { loadPublicApi } from "../owlapi-reference/comparison-public-api.mjs";
import { failureOutcome as failure } from "./failure-outcome.mjs";
import { importEvidence } from "./import-evidence.mjs";
import {
  loadDifference,
  trialOutcome,
  VerificationError,
  verifiedRejection,
} from "./load-observation.mjs";
import { modelOutcome } from "./model-outcome.mjs";
import { blockNetworkClients } from "./network-clients.mjs";
import { observeProcessQos } from "./process-qos.mjs";
import { restrictWorkerEnvironment } from "./worker-environment.mjs";
import {
  guardRuntimeResolution,
  resolutionSignals,
} from "./runtime-resolution.mjs";

const requestPath = process.argv[2];
const request = JSON.parse(readFileSync(requestPath, "utf8"));
const { emit, checkpoint, flush } = performanceWorkerReporter(request);
const { consumerDirectory, packageDirectory, metric, untimed } = request;
let binding = null;

// Count attempts even when the package catches the error. Leave the child
// process API available for the worker's QoS observation.
function installOfflineClients() {
  const attempts = installOfflineFetch(() => "fetch");
  blockNetworkClients(() => {
    attempts.push("network");
    throw new Error("Comparison workers run offline");
  });
  return attempts;
}

// Capture the native observer before any subject can resync built-in exports.
const { getCompileCacheDir } = nodeModule;
function cacheDisabled() {
  return (
    !Object.hasOwn(process.env, "NODE_OPTIONS") &&
    !Object.hasOwn(process.env, "NODE_COMPILE_CACHE") &&
    typeof getCompileCacheDir === "function" &&
    getCompileCacheDir() === undefined
  );
}

// Node checks NODE_DISABLE_COMPILE_CACHE at call time, after our environment
// allowlist has removed it. Keep both public APIs disabled until worker exit.
function disableCompileCache() {
  const status = nodeModule.constants.compileCacheStatus.DISABLED;
  nodeModule.enableCompileCache = () => ({ status });
  syncBuiltinESMExports();
}

// Check the shared source clock even when the requested metric discards timings.
function checkTrial({ configuration, sourceClock }, sample) {
  const { sampleId, imports, loaderOptions = {} } = request;
  readSourceLoadTrial(
    {
      sampleId,
      status: "completed",
      clock: "source-through-load",
      clockSource: "process.hrtime.bigint",
      sourceTransport: sourceClock.transport,
      documentLimits: configuration,
      sourceToLoadNanos: [sample.sourceToLoadNanos],
      wallNanos: [sample.wallNanos],
      sourceToLoadRefusalNanos: [],
    },
    { imports, jsLoaderOptions: loaderOptions },
    "js",
    { sampleId, count: 1 },
  );
}

// Mirror NUMERIC_LIMITS in model/owlOntologyLoaderConfiguration.js without
// loading the checkout into the sampled process. Archives may expose only a
// subset, including non-enumerable accessors on the prototype.
const publicLimits = [
  "maxAnnotationDepth",
  "maxAxioms",
  "maxBlankNodes",
  "maxEntityDeclarations",
  "maxEntityExpansionDepth",
  "maxEntityReplacementLength",
  "maxExpandedXmlBytes",
  "maxExpressionDepth",
  "maxImportCount",
  "maxImportDepth",
  "maxInputBytes",
  "maxQuads",
  "maxRdfListLength",
  "maxRedirects",
  "maxRemoteDocumentBytes",
  "maxRetries",
  "maxSniffBytes",
  "maxSniffTriviaBytes",
  "maxTokenCount",
  "maxTokenLength",
  "maxTurtleNestingDepth",
  "maxXmlNestingDepth",
  "timeoutMs",
];

// Read each getter once so the digest describes the values actually checked.
// No clock or completed model is required to observe loader configuration.
function observeSettings({ configuration, sourceClock }) {
  const { loaderOptions = {}, sourceTransport } = request;
  const profile = configuration.getBehaviorProfileId();
  const parsingMode = configuration.parsingMode;
  const transport = sourceClock.transport;
  const requested = new Map(
    Object.keys(loaderOptions).map((key) => [key, configuration[key]]),
  );
  const setting = (key) =>
    requested.has(key) ? requested.get(key) : configuration[key];
  const limits = {};
  for (const key of new Set([
    ...publicLimits.filter((name) => name in configuration),
    ...Object.keys(configuration),
    ...requested.keys(),
  ])) {
    if (!/^max[A-Z]|^timeoutMs$/u.test(key)) continue;
    const value = setting(key);
    if (value === undefined && requested.has(key)) continue;
    if (value === Infinity) limits[key] = "unlimited";
    else if (Number.isSafeInteger(value) && value >= 0) limits[key] = value;
    else throw new VerificationError("loader-limit", "Invalid loader limit");
  }
  // Java reads this private limit through a getter. Mirror the XML policy's
  // signed-int parsing and effective unlimited value without importing local OWLAPI.
  if (profile === "java-owlapi-5.5.1") {
    const raw = configuration.getEntityExpansionLimit();
    const value = Number(raw);
    if (!/^[+-]?\d+$/u.test(raw) || value < -2147483648 || value > 2147483647)
      throw new VerificationError(
        "entity-limit",
        "Invalid entity expansion limit",
      );
    limits.entityExpansionLimit = value > 0 ? value : "unlimited";
  }
  // Bind observed package defaults too. Do not copy arbitrary configuration values.
  const options = {};
  for (const key of [
    "collectWarnings",
    "loadAnnotationAxioms",
    "remoteImports",
    "remoteJsonLdContexts",
    "sourceLocations",
    "rdfDatasetGraphPolicy",
    "missingImportHandling",
  ]) {
    options[key] = setting(key) ?? null;
  }
  for (const [key, value] of requested)
    if (!Object.hasOwn(limits, key) && !Object.hasOwn(options, key))
      options[key] = value ?? null;
  return {
    settings: comparisonIdentity({
      profile,
      parsingMode,
      limits,
      options,
      transport,
    }),
    matches:
      transport.root === sourceTransport &&
      transport.imports.every((item) => item.transport === sourceTransport) &&
      profile === request.behaviorProfileId &&
      parsingMode === request.parsingMode &&
      Object.entries(loaderOptions).every(
        ([key, value]) => requested.get(key) === value,
      ),
  };
}

function axiomCount(ontology, directCounts) {
  const count = ontology.getAxiomCount();
  if (!Number.isSafeInteger(count) || count < 0)
    throw new VerificationError("axiom-count", "Invalid axiom count");
  directCounts?.set(ontology, count);
  return count;
}

// Do not rely on closure order or combine different documents into a single sum.
function closureCounts(root, closure, acquisition, directCounts) {
  const members = [];
  for (const member of closure) {
    if (member === root) continue;
    const { ontologyIRI, versionIRI } = member.getOntologyID();
    members.push(
      comparisonIdentity([
        ontologyIRI?.value ?? null,
        versionIRI?.value ?? null,
        axiomCount(member, directCounts),
      ]),
    );
  }
  if (!closure.has(root) || members.length !== closure.size - 1)
    throw new VerificationError("invalid-closure", "Invalid closure");
  return {
    axioms: axiomCount(root, directCounts),
    imports: members.length,
    importCounts: comparisonIdentity({ members: members.sort(), acquisition }),
  };
}

// Retain only complete observations in load order. Never derive a local
// classification from a package's message or other untrusted text.
function mismatch(phase, error, first, second) {
  const observations = [first, second].filter(Boolean);
  const code = VerificationError.codeOf(error);
  const projected = failure("mismatch", phase, error);
  return {
    status: "mismatch",
    outcome: comparisonIdentity({
      failure: projected.outcome,
      code,
      observations,
    }),
    ...(observations.length && { observations }),
  };
}

// Collect each completed clock before verification can reject the load.
const load = [];
const manager = [];
const clocks = () => (load.length ? { load, manager } : {});
let verifiedPublic;
let graph;
let networkRequests = [];
let reportedAttempts = 0;
const { stop, watchExit } = resolutionSignals(
  requestPath,
  request.retainProgress,
);
function networkAttempted() {
  reportedAttempts = networkRequests.length;
  return reportedAttempts > 0;
}
// Preserve typed failure evidence and any completed observations.
function withNetworkEvidence(typed, status = typed.status) {
  // Count further attempts without rehashing a failure already reported
  // at a checkpoint. The verdict must agree with that operation.
  const alreadyReported = reportedAttempts > 0;
  if (!networkAttempted() || alreadyReported) return typed;
  return {
    ...typed,
    status,
    outcome: comparisonIdentity({ network: true, failure: typed.outcome }),
  };
}
async function measure(resolveImport, consumerURL) {
  if (
    !cacheDisabled() ||
    !consumerDirectory ||
    !packageDirectory ||
    typeof untimed !== "boolean" ||
    !["process.peak-working-set", "ontology.load", "both"].includes(metric)
  )
    return failure("unsupported", "setup");

  // Keep the cache guard above so filtering cannot conceal inherited settings.
  restrictWorkerEnvironment();
  disableCompileCache();
  // An import failure can be caught by the package. Stop before its handler
  // or the worker's public-refusal and progress recovery paths can run.
  try {
    resolveImport = guardRuntimeResolution(
      request,
      stop,
      consumerURL,
      resolveImport,
    );
  } catch {
    stop();
  }
  let prepared;
  try {
    let resolved;
    // Subject modules can call or capture clients as soon as evaluation starts.
    networkRequests = installOfflineClients();
    const api = await loadPublicApi({
      consumerDirectory,
      packageDirectory,
      resolveImport,
      onResolve(subpath, path) {
        // loadPublicApi checks real containment before invoking this callback.
        if (subpath === "apibinding")
          resolved = relative(
            realpathSync(packageDirectory),
            realpathSync(path),
          )
            .split(sep)
            .join("/");
      },
    });
    binding = resolved;
    // Preparation and the first manager can terminate before model verification.
    if (request.retainProgress)
      await flush({ kind: "binding", module: binding });
    prepared = prepareComparisonLoad(
      api,
      {
        ...request,
        performance: { clock: "source-through-load", measurement: true },
      },
      undefined,
      networkRequests,
    );
  } catch (error) {
    return failure("unsupported", "prepare", error);
  }

  const timed = !untimed && metric !== "process.peak-working-set";

  let counts;
  for (let index = 0; index < (timed || untimed ? 2 : 1); index++) {
    // Validate the same public operation first. Only the fresh graph replay
    // can expose document contexts. Keep only scalar evidence between loads.
    const replay = untimed && index === 1;
    // Drop each live manager and ontology before starting the next load.
    const sample = await prepared.loadTimed({
      graph: replay,
      checkpoint:
        !untimed && index === 0
          ? (phase) => {
              if (phase === "before") return checkpoint(phase);
            }
          : undefined,
    });

    if (sample.missing)
      return {
        ...failure("unsupported", sample.missing),
        reason: sample.missing,
      };
    if (sample.failed) {
      const typed = failure(
        sample.phase.endsWith("-acquisition")
          ? "lost"
          : replay
            ? "mismatch"
            : "refused",
        sample.phase,
        sample.error,
      );
      const rejected = {
        ...withNetworkEvidence(typed, "mismatch"),
        attempt: timed ? index + 1 : 1,
        phase: sample.phase,
        ...(timed && {
          refusalLoad: sample.sourceToLoadNanos,
          refusalManager: sample.wallNanos,
        }),
      };
      const cold = !untimed && index === 0;
      if (cold) await checkpoint("after", { module: binding, ...rejected });
      else if (request.retainProgress)
        // Settings getters can terminate the process even after a typed refusal.
        await flush({
          kind: "unsuccessful",
          module: binding,
          operation: { module: binding, ...clocks(), ...rejected },
        });
      let actual;
      try {
        actual = observeSettings(prepared);
      } catch {
        // A broken getter cannot erase the original refusal or its clocks.
      }
      return {
        rejected,
        failedSettings: actual?.settings ?? null,
        settingsMismatch:
          !actual?.matches ||
          (counts !== undefined && counts.settings !== actual.settings),
      };
    }
    if (timed) {
      load.push(sample.sourceToLoadNanos);
      manager.push(sample.wallNanos);
    }
    const network = networkAttempted()
      ? failure("mismatch", "network")
      : undefined;
    // Report the completed operation before waiting for a fallible OS query.
    // Leave traversal, digests and model checks outside the peak window.
    if (!untimed && index === 0)
      await checkpoint("after", { module: binding, ...clocks(), ...network });
    if (timed && index === 1 && request.retainProgress)
      await flush({ kind: "reload", module: binding, ...clocks(), ...network });
    if (network) return network;
    const root = sample.ontology;
    const directCounts = untimed ? new Map() : undefined;
    let current, closure, proof, actual;
    try {
      closure = sample.manager.getImportsClosure(root);
      proof = importEvidence(request, sample, closure);
      actual = observeSettings(prepared);
      current = {
        ...closureCounts(root, closure, proof.acquisition, directCounts),
        settings: actual.settings,
      };
    } catch (error) {
      return mismatch("verification", error, counts);
    }
    try {
      if (!actual.matches)
        throw new VerificationError(
          "loader-settings",
          "Unexpected loader settings",
        );
      checkTrial(prepared, sample);
    } catch (error) {
      const trial = mismatch("trial", error, counts, current);
      return {
        ...trial,
        reason: "settings",
        ...(!untimed && { trialFailure: trial.outcome }),
      };
    }
    const reason = counts && loadDifference(current, counts);
    if (reason && !replay)
      return {
        ...mismatch(reason, undefined, counts, current),
        reason,
      };
    let model, graphDigest;
    if (untimed) {
      try {
        model = modelOutcome(
          root,
          closure,
          sample.manager,
          undefined,
          request,
          directCounts,
        );
        if (replay) {
          const { publicModel } = verifiedPublic;
          if (!proof.contexts || model !== publicModel || reason)
            return {
              status: "mismatch",
              outcome: comparisonIdentity({
                stage: "graph",
                publicModel,
                graphModel: model,
                publicCounts: counts,
                graphCounts: current,
              }),
              observations: [counts, current],
              ...(reason && { reason }),
            };
          graphDigest = modelOutcome(
            root,
            closure,
            sample.manager,
            proof.contexts,
            request,
            directCounts,
          );
        }
      } catch (error) {
        return mismatch("verification", error, counts, current);
      }
    }
    // Package getters can catch a blocked fetch even in the final graph
    // diagnostics. Publish only the prefix verified without such attempts.
    await setImmediate();
    if (networkAttempted()) return mismatch("network", undefined, counts);
    counts = current;
    if (timed && index === 0 && request.retainProgress)
      await flush({ kind: "cold", module: binding, observation: counts });
    if (replay) {
      graph = graphDigest;
      counts.outcome = comparisonIdentity({
        publicModel: verifiedPublic.publicModel,
        graph,
      });
    } else if (untimed) {
      verifiedPublic = { publicModel: model, publicCounts: current };
      if (request.retainProgress)
        await flush({ kind: "public", module: binding, ...verifiedPublic });
    }
  }
  if (!cacheDisabled()) return failure("failed", "cache");
  return { status: "completed", ...counts };
}

/** The consumer bootstrap supplies its native ESM resolver before measurement. */
export async function run(resolveImport, consumerURL) {
  let result = await measure(resolveImport, consumerURL).catch((error) =>
    isManagerProfileMismatch(error)
      ? {
          ...failure("mismatch", "manager-profile", error),
          reason: "manager-profile",
        }
      : failure("failed", "worker", error),
  );
  // Successful verification already drained queued clients. Exceptional
  // returns can bypass that check, even during manager creation or replay.
  let rejection;
  if (result.status !== "completed") {
    await setImmediate();
    if (result.rejected) {
      const { rejected, failedSettings, settingsMismatch } = result;
      const evidence = {
        failedSettings,
        settingsMismatch,
        network: networkAttempted(),
      };
      rejection = { kind: "rejection", module: binding, ...evidence };
      result = verifiedRejection(rejected, evidence);
    } else {
      result = withNetworkEvidence(result);
      // Include any queued blocked request in the failure before binding it
      // to the measured observations. Prechecks have their own graph envelope.
      if (result.trialFailure !== undefined) {
        result.trialFailure = result.outcome;
        result.outcome = trialOutcome(result.trialFailure, result.observations);
      }
    }
  }
  // Replay can fail even before a graph manager exists. Keep the public model
  // in the digest and expose only observations that actually completed.
  let replayDigest = graph;
  if (verifiedPublic && result.status !== "completed") {
    result.observations ??= [verifiedPublic.publicCounts];
    if (!graph && result.observations.length === 1) result.replayFailed = true;
    replayDigest = result.outcome;
    result.outcome = comparisonIdentity({
      ...verifiedPublic,
      failure: result.outcome,
    });
  }
  // Flush before entering a potentially blocking QoS query.
  const verdict = { module: binding, ...clocks(), ...result };
  if (request.retainProgress) {
    // Queue in protocol order without yielding between the checked rejection
    // and its verdict. Both describe the same cutoff for network evidence.
    await Promise.all([
      rejection && flush(rejection),
      flush({ kind: "verdict", ...verdict, replayDigest }),
    ]);
  }
  emit({
    kind: "sample",
    qos: await observeProcessQos().catch(() => null),
    ...(!request.retainProgress && verdict),
  });
  // Arm after package initialization and the final reply. A late attempt
  // cannot be added to the verdict already sent to the controller.
  watchExit?.(
    () => cacheDisabled() && networkRequests.length === reportedAttempts,
  );
}
