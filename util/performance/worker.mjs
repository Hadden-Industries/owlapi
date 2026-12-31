/** One isolated outcome, cold memory sample, or cold/warm pair (DEC-171). */
import { readFileSync, realpathSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import * as nodeModule from "node:module";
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
import { loadPublicApi } from "../owlapi-reference/comparison-subject.mjs";
import { failureOutcome as failure } from "./failure-outcome.mjs";
import { importEvidence } from "./import-evidence.mjs";
import { loadDifference, VerificationError } from "./load-observation.mjs";
import { modelOutcome } from "./model-outcome.mjs";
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

// Cover ordinary Node HTTP clients in this fresh measurement process. This
// is an offline observation guard, not a sandbox for hostile package code.
function installOfflineClients() {
  const attempts = installOfflineFetch(() => "fetch");
  function block() {
    attempts.push("http");
    throw new Error("Comparison workers run offline");
  }
  for (const client of [http, https]) {
    client.request = block;
    client.get = block;
  }
  http.ClientRequest = new Proxy(http.ClientRequest, {
    apply: block,
    construct: block,
  });
  nodeModule.syncBuiltinESMExports();
  return attempts;
}

function cacheDisabled() {
  return (
    !Object.hasOwn(process.env, "NODE_OPTIONS") &&
    !Object.hasOwn(process.env, "NODE_COMPILE_CACHE") &&
    typeof nodeModule.getCompileCacheDir === "function" &&
    nodeModule.getCompileCacheDir() === undefined
  );
}

// Check the shared source clock even when the requested metric discards timings.
function checkTrial({ configuration, sourceClock }, sample) {
  const { sampleId, imports, loaderOptions = {}, sourceTransport } = request;
  const { transport } = readSourceLoadTrial(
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
  if (
    transport.root !== sourceTransport ||
    transport.imports.some((item) => item.transport !== sourceTransport) ||
    configuration.getBehaviorProfileId() !== request.behaviorProfileId ||
    configuration.parsingMode !== request.parsingMode ||
    Object.entries(loaderOptions).some(
      ([key, value]) => configuration[key] !== value,
    )
  )
    throw new VerificationError(
      "loader-settings",
      "Unexpected loader settings",
    );
}

function settingsDigest({ configuration, sourceClock }) {
  const limits = {};
  for (const key of Object.keys(configuration)) {
    if (!/^max[A-Z]|^timeoutMs$/u.test(key)) continue;
    const value = configuration[key];
    if (value === Infinity) limits[key] = "unlimited";
    else if (Number.isSafeInteger(value) && value >= 0) limits[key] = value;
    else throw new VerificationError("loader-limit", "Invalid loader limit");
  }
  // Java reads this private limit through a getter. Mirror the XML policy's
  // signed-int parsing and effective unlimited value without importing local OWLAPI.
  if (configuration.getBehaviorProfileId() === "java-owlapi-5.5.1") {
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
    options[key] = configuration[key] ?? null;
  }
  return comparisonIdentity({
    profile: configuration.getBehaviorProfileId(),
    parsingMode: configuration.parsingMode,
    limits,
    options,
    transport: sourceClock.transport,
  });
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
async function measure(resolveImport) {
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
  // An import failure can be caught by the package. Stop before its handler
  // or the worker's public-refusal and progress recovery paths can run.
  try {
    guardRuntimeResolution(request, stop);
  } catch {
    stop();
  }
  let prepared;
  try {
    let resolved;
    // Subject modules can call or capture fetch as soon as evaluation starts.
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
    if (untimed && request.retainProgress)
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

    if (sample.failed) {
      const rejected = {
        ...(networkAttempted()
          ? failure("mismatch", "network")
          : failure(
              sample.phase.endsWith("-acquisition")
                ? "lost"
                : replay
                  ? "mismatch"
                  : "refused",
              sample.phase,
              sample.error,
            )),
        attempt: timed ? index + 1 : 1,
        phase: sample.phase,
        ...(timed && {
          refusalLoad: sample.sourceToLoadNanos,
          refusalManager: sample.wallNanos,
        }),
      };
      if (!untimed && index === 0)
        await checkpoint("after", { module: binding, ...rejected });
      return rejected;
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
    let current, closure, proof;
    try {
      closure = sample.manager.getImportsClosure(root);
      proof = importEvidence(request, sample, closure);
      current = {
        ...closureCounts(root, closure, proof.acquisition, directCounts),
        settings: settingsDigest(prepared),
      };
    } catch (error) {
      return mismatch("verification", error, counts);
    }
    try {
      checkTrial(prepared, sample);
    } catch (error) {
      return {
        ...mismatch("trial", error, counts, current),
        reason: "settings",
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
  if (!cacheDisabled()) return failure("unsupported", "cache");
  return { status: "completed", ...counts };
}

/** The consumer bootstrap supplies its native ESM resolver before measurement. */
export async function run(resolveImport) {
  const result = await measure(resolveImport).catch((error) =>
    isManagerProfileMismatch(error)
      ? {
          ...failure("mismatch", "manager-profile", error),
          reason: "manager-profile",
        }
      : failure("failed", "worker", error),
  );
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
  if (request.retainProgress)
    await flush({ kind: "verdict", ...verdict, replayDigest });
  emit({
    kind: "sample",
    qos: await observeProcessQos().catch(() => null),
    ...(!request.retainProgress && verdict),
  });
  // Arm after package initialization and the final reply. A late attempt
  // cannot be added to the verdict already sent to the controller.
  watchExit?.(() => networkRequests.length === reportedAttempts);
}
