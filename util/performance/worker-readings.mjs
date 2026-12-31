/** Validate the measurement stream and derive run rows from its verified prefix. */
import assert from "node:assert/strict";
import {
  coldCheckpointClockPairs,
  hasComparisonEvidence,
  hasExpectedBinding,
  loadDifference,
  missingLoad,
  needsBindingObservation,
  requiresColdObservation,
  verifiedRejection,
} from "./load-observation.mjs";
import {
  resolutionMonitor,
  RuntimeResolutionError,
} from "./runtime-resolution.mjs";
import { startsManager } from "../owlapi-reference/comparison-clock.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { hasMemoryCheckpoints } from "../owlapi-reference/comparison-performance.mjs";

// A process may die between checkpoints. Never infer a missing reading.
function observedPeaks({ checkpoints }) {
  const phases = ["before", "after"];
  const peak = [];
  for (const i of phases.keys()) {
    if (
      !hasMemoryCheckpoints(
        { checkpoints: checkpoints?.slice(0, i + 1) },
        phases.slice(0, i + 1),
        "js",
      )
    )
      break;
    peak.push(checkpoints[i].peakRssBytes);
  }
  return peak.length ? { peak } : {};
}

function processFailure(error) {
  if (error.workerStarted === false)
    return { status: "lost", reason: "launch" };
  return error.code === "ABORT_ERR"
    ? { status: "timeout", reason: "deadline" }
    : { status: "crashed", reason: "process" };
}

// A provenance failure invalidates the run even after a valid progress prefix.
function checkRuntime(error) {
  if (error instanceof RuntimeResolutionError) throw error;
}

/** Preserve each completed stage independently of the final QoS reply. */
export function precheckFailure(error) {
  checkRuntime(error);
  const { binding, verifiedPublic, operation, verdict, reply } =
    error.progress ?? {};
  if (!verdict && operation?.phase)
    return {
      sample: {
        ...operation,
        ...(verifiedPublic && {
          observations: [verifiedPublic.publicCounts],
          replayFailed: true,
          outcome: comparisonIdentity({
            publicModel: verifiedPublic.publicModel,
            publicCounts: verifiedPublic.publicCounts,
            failure: operation.outcome,
          }),
        }),
        qos: null,
      },
      failure: { ...processFailure(error), beforeVerdict: true },
    };
  if (!verdict && verifiedPublic) {
    const { module, publicModel, publicCounts } = verifiedPublic;
    const failure = processFailure(error);
    return {
      sample: {
        module,
        status: failure.status,
        outcome: comparisonIdentity({ publicModel, publicCounts, failure }),
        observations: [publicCounts],
        replayFailed: true,
        qos: null,
      },
    };
  }
  const failure = processFailure(error);
  if (!verdict) {
    if (!binding) return { failure };
    return {
      sample: {
        module: binding,
        status: failure.status,
        outcome: comparisonIdentity(failure),
        qos: null,
      },
    };
  }
  return {
    sample: reply ?? { ...verdict, qos: null },
    failure: { ...failure, beforeReply: !reply },
  };
}

/** Preserve the sampler's failure origin. Never classify stderr from a package. */
export function workerFailure(error, expected, metric, qos) {
  checkRuntime(error);
  const { operation, cold, reload, verdict, reply } = error.progress ?? {};
  const sample = reply ?? verdict ?? reload ?? operation;
  if (sample?.status) {
    const reading = workerReading(
      {
        ...sample,
        cold,
        checkpoints: error.checkpoints,
        qos: reply?.qos ?? null,
      },
      expected,
      metric,
      qos,
    );
    // A sampler stop cancels the acknowledgement itself. Any independent
    // exit before the verdict is additional evidence, even on input loss.
    if (error.code === "ERR_WORKING_SET_OBSERVATION") return reading;
    const failure = processFailure(error);
    if (sample.status !== "completed") {
      const stage = reply
        ? "exitAfterReply"
        : verdict
          ? "exitAfterVerdict"
          : "exitAfterOperation";
      return {
        ...reading,
        [stage]: failure.status,
        ...(stage === "exitAfterOperation" &&
          sample.phase &&
          reading.peak?.length === 2 &&
          sample.failedSettings === undefined && { settingsPending: true }),
        ...(reading.status === "lost" && { status: failure.status }),
      };
    }
    const observed = observation(sample);
    const coldMismatch = cold && loadDifference(cold, expected);
    return {
      ...reading,
      ...failure,
      ...(coldMismatch && { coldMismatch }),
      observations: cold ? [cold, observed] : [observed],
    };
  }
  const evidence = {
    ...observedPeaks(error),
    ...(sample && metric !== "process.peak-working-set" && clocks(sample)),
    ...coldEvidence(cold, expected),
  };
  if (error.code === "ERR_WORKING_SET_OBSERVATION")
    return { ...evidence, status: "lost", reason: "sampler" };
  return withBinding(
    { ...evidence, ...processFailure(error) },
    error.progress?.binding,
  );
}

// The path is already in the run header. Only retain whether this worker
// actually reported importing it when the operation cannot establish that.
function withBinding(reading, binding) {
  return needsBindingObservation(reading)
    ? { ...reading, bindingObserved: Boolean(binding) }
    : reading;
}

function qosEvidence(sample, expected) {
  if (!sample || expected === undefined || sample.qos === expected) return {};
  return { qosIssue: sample.qos ? "changed" : "missing" };
}

// An observed change is evidence of drift, not a lost instrument reading.
function qosStatus(issue) {
  return issue === "missing" ? "lost" : "mismatch";
}

function observation({ settings, importCounts, axioms, imports }) {
  return { settings, importCounts, axioms, imports };
}

// Keep a completed first load independently of the reload's failure class.
function coldEvidence(cold, expected) {
  if (!cold) return {};
  const coldMismatch = loadDifference(cold, expected);
  return { observations: [cold], ...(coldMismatch && { coldMismatch }) };
}

/** Preserve a package verdict even when the process settings cannot be verified. */
export function precheckOutcome(number, sample, failure, qos) {
  const evidence = qosEvidence(sample, qos);
  const row = {
    t: "outcome",
    case: number,
    module: sample?.module ?? null,
    outcome: sample?.outcome ?? comparisonIdentity(failure),
    ...(sample?.phase && { phase: sample.phase }),
    ...(missingLoad(sample?.reason) && { reason: sample.reason }),
    ...(failure?.beforeVerdict &&
      sample?.failedSettings === undefined && { settingsPending: true }),
    ...(sample?.failedSettings !== undefined && {
      failedSettings: sample.failedSettings,
    }),
    ...(sample?.phase &&
      sample.reason === "settings" && { reason: "settings" }),
    ...(sample?.replayFailed && { replayFailed: true }),
    ...(sample?.observations && { observations: sample.observations }),
    ...(sample &&
      failure &&
      sample.status !== "completed" && {
        [failure.beforeVerdict
          ? "exitAfterOperation"
          : failure.beforeReply
            ? "exitAfterVerdict"
            : "exitAfterReply"]: failure.status,
      }),
    ...evidence,
  };
  if (failure?.reason === "launch") return { ...row, ...failure };
  if (sample?.status === "lost")
    return {
      ...row,
      status: failure?.status ?? "lost",
      reason: "acquisition",
      phase: sample.phase,
    };
  if (sample?.status === "completed") {
    const observed = observation(sample);
    return failure || evidence.qosIssue
      ? {
          ...row,
          status: failure?.status ?? qosStatus(evidence.qosIssue),
          observations: [observed],
        }
      : { ...row, status: "loaded", ...observed };
  }
  const status = ["unsupported", "refused", "mismatch", "timeout"].includes(
    sample?.status,
  )
    ? sample.status
    : (failure?.status ?? "crashed");
  return { ...row, status };
}

function positive(value) {
  return Number.isSafeInteger(value) && value > 0;
}

// Keep only the valid prefix. A refusal is separate from completed load clocks.
function clocks(sample) {
  const load = [],
    manager = [];
  for (const i of [0, 1]) {
    const ns = sample.load?.[i],
      wall = sample.manager?.[i];
    if (!positive(ns) || !positive(wall) || wall > ns) break;
    load.push(ns);
    manager.push(wall);
  }
  const result = load.length ? { load, manager } : {};
  if (positive(sample.refusalLoad)) {
    result.refusalLoad = sample.refusalLoad;
    if (
      positive(sample.refusalManager) &&
      sample.refusalManager <= sample.refusalLoad
    )
      result.refusalManager = sample.refusalManager;
  }
  return result;
}

// Success reports matching counts once. Discarding a separate failure report
// could hide a contradictory reload behind those counts.
function checkMeasuredObservations(sample) {
  if (sample.status === "completed" && Object.hasOwn(sample, "observations"))
    throw Error(
      "Inconsistent performance worker progress: observations on success",
    );
}

/** Preserve observed evidence on excluded attempts. Reject malformed completed
 * clocks or observations rather than attributing protocol errors to the package. */
export function workerReading(sample, expected, metric, qos) {
  return withBinding(
    classifyReading(sample, expected, metric, qos),
    sample.module,
  );
}

function classifyReading(sample, expected, metric, qos) {
  checkMeasuredObservations(sample);
  const timed = metric !== "process.peak-working-set";
  const evidence = {
    ...observedPeaks(sample),
    ...qosEvidence(sample, qos),
    ...(timed && clocks(sample)),
    ...(sample.outcome && { outcome: sample.outcome }),
    ...(sample.trialFailure !== undefined && {
      trialFailure: sample.trialFailure,
    }),
    ...(sample.failedSettings !== undefined && {
      failedSettings: sample.failedSettings,
    }),
    ...(sample.phase && { phase: sample.phase, attempt: sample.attempt }),
    ...(sample.status !== "completed" && coldEvidence(sample.cold, expected)),
  };
  if (
    sample.failedSettings !== undefined &&
    (sample.failedSettings === null ||
      (expected?.settings && expected.settings !== sample.failedSettings))
  )
    return { ...evidence, status: "mismatch", reason: "settings" };
  if (sample.status === "lost")
    return {
      ...evidence,
      status: evidence.coldMismatch ? "mismatch" : "lost",
      reason: "acquisition",
    };
  if (sample.status === "refused")
    return { ...evidence, status: "refused", reason: "public-load" };
  if (
    sample.status === "unsupported" &&
    sample.reason === "missing-public-load"
  )
    return { ...evidence, status: "unsupported", reason: sample.reason };
  if (sample.status === "unsupported")
    return { ...evidence, status: "refused", reason: "prepare" };
  if (sample.status === "mismatch")
    return {
      ...evidence,
      status: "mismatch",
      reason: sample.reason ?? "public-load",
      ...(sample.observations && { observations: sample.observations }),
    };
  if (sample.status !== "completed")
    return { ...evidence, status: "crashed", reason: "process" };
  const reason = loadDifference(sample, expected);
  if (reason) {
    const observed = observation(sample);
    return {
      ...evidence,
      status: "mismatch",
      reason,
      observations: timed ? [observed, observed] : [observed],
    };
  }
  if (evidence.peak?.length !== 2)
    return { ...evidence, status: "crashed", reason: "process" };
  if (
    timed &&
    (evidence.load?.length !== 2 ||
      sample.load.length !== 2 ||
      sample.manager.length !== 2)
  )
    throw Error("Invalid completed load clocks");
  if (evidence.qosIssue)
    return { ...evidence, status: qosStatus(evidence.qosIssue), reason: "qos" };
  return { ...evidence, status: "loaded" };
}

/** Validate the measurement-only stream as it arrives. A later exit cannot
 * revoke an accepted operation, verified cold observation or final verdict. */
export function measurementProgress(
  { metric, untimed, sourceTransport },
  resolvedModule,
  requestPath,
) {
  const count = (value) => Number.isSafeInteger(value) && value >= 0;
  const timed = !untimed && metric !== "process.peak-working-set";
  const progress = {};
  const digest = (value) =>
    typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
  function requireProgress(condition) {
    if (!condition) throw Error("Inconsistent performance worker progress");
  }
  function checkBinding(message) {
    requireProgress(message);
    if (
      !hasExpectedBinding(message, resolvedModule) ||
      (message.module === null &&
        (message.kind !== "verdict" ||
          !["unsupported", "failed"].includes(message.status) ||
          progress.binding ||
          progress.operation))
    )
      throw new RuntimeResolutionError("Worker module differs from resolution");
  }
  function checkClocks(message) {
    const { load = [], manager = [] } = message;
    requireProgress(
      Array.isArray(load) &&
        Array.isArray(manager) &&
        load.length === manager.length &&
        load.length <= 2 &&
        load.every(
          (ns, i) =>
            Number.isSafeInteger(ns) &&
            Number.isSafeInteger(manager[i]) &&
            ns >= manager[i] &&
            manager[i] > 0,
        ),
    );
    if (!timed)
      requireProgress(
        !(
          "load" in message ||
          "manager" in message ||
          "refusalLoad" in message ||
          "refusalManager" in message
        ),
      );
    if (message.phase) {
      requireProgress(
        load.length < 2 &&
          message.attempt === load.length + 1 &&
          digest(message.outcome),
      );
      const source = message.phase === "source-construction";
      const input = ["root-acquisition", "import-acquisition"].includes(
        message.phase,
      );
      requireProgress(
        (source || input || message.phase === "public-load") &&
          (message.status === "mismatch" ||
            message.status === (input ? "lost" : "refused")),
      );
      if (timed) {
        const { refusalManager: wall, refusalLoad: ns } = message;
        requireProgress(
          Number.isSafeInteger(ns) &&
            ns > 0 &&
            (startsManager(message.phase, sourceTransport)
              ? positive(wall) && wall <= ns
              : wall === undefined),
        );
      }
    } else
      requireProgress(
        message.attempt === undefined &&
          message.refusalLoad === undefined &&
          message.refusalManager === undefined &&
          message.status !== "refused" &&
          message.status !== "lost",
      );
  }
  function checkedObservation(value) {
    requireProgress(value && Object.keys(value).length === 4);
    const { axioms, imports, settings, importCounts } = value;
    requireProgress(
      count(axioms) && count(imports) && [settings, importCounts].every(digest),
    );
    return { axioms, imports, settings, importCounts };
  }
  // The graph or failure digest must combine with the same model and counts
  // that were flushed before the second manager could run.
  function checkPrecheck(message) {
    const { verifiedPublic } = progress;
    const { observations, status, replayDigest, replayFailed } = message;
    if (observations) {
      requireProgress(message.module && Array.isArray(observations));
      observations.forEach(checkedObservation);
    }
    if (!verifiedPublic) {
      requireProgress(
        status !== "completed" &&
          !replayFailed &&
          replayDigest === undefined &&
          (observations === undefined ||
            (status === "mismatch" && observations.length === 1)),
      );
      return;
    }
    const { publicModel, publicCounts } = verifiedPublic;
    requireProgress(digest(replayDigest));
    if (status === "completed") {
      requireProgress(
        !observations &&
          !loadDifference(message, publicCounts) &&
          message.outcome ===
            comparisonIdentity({ publicModel, graph: replayDigest }),
      );
    } else {
      requireProgress(
        status !== "refused" &&
          observations?.length ===
            (replayFailed || status === "unsupported" ? 1 : 2) &&
          (replayFailed || status === "mismatch" || status === "unsupported") &&
          !loadDifference(observations[0], publicCounts) &&
          message.outcome ===
            comparisonIdentity({
              publicModel,
              publicCounts,
              failure: replayDigest,
            }),
      );
    }
  }
  function accept(message, points) {
    const { operation, cold, reload, verdict, verifiedPublic } = progress;
    requireProgress(
      message.trialFailure === undefined ||
        (!untimed &&
          message.kind === "verdict" &&
          points === 2 &&
          operation &&
          !operation.status &&
          Boolean(cold) === Boolean(reload)),
    );
    if (message.kind === "sample") {
      requireProgress(
        verdict &&
          !progress.reply &&
          (message.qos === null ||
            (typeof message.qos === "string" && message.qos.length > 0)) &&
          Object.keys(message).every((key) =>
            ["caseId", "executionId", "sampleId", "kind", "qos"].includes(key),
          ),
      );
      progress.reply = {
        ...verdict,
        kind: "sample",
        qos: message.qos,
        ...(cold && { cold }),
      };
      return progress.reply;
    }
    requireProgress(!verdict);
    if (message.kind === "checkpoint") {
      requireProgress(!untimed && progress.binding);
      if (message.phase === "before") {
        requireProgress(message.operation === undefined);
        return;
      }
      const current = message.operation;
      checkBinding(current);
      checkClocks(current);
      requireProgress(
        current.failedSettings === undefined &&
          current.trialFailure === undefined &&
          current.module &&
          (current.phase ||
            current.status === undefined ||
            (current.status === "mismatch" && digest(current.outcome))) &&
          (current.attempt === 1 || current.attempt === undefined) &&
          (current.load?.length ?? 0) ===
            coldCheckpointClockPairs(timed, current.phase),
      );
      progress.operation = current;
      return;
    }
    checkBinding(message);
    if (message.kind === "binding") {
      requireProgress(
        points === 0 &&
          !progress.binding &&
          Object.keys(message).every((key) =>
            ["caseId", "executionId", "sampleId", "kind", "module"].includes(
              key,
            ),
          ),
      );
      progress.binding = message.module;
      return;
    }
    requireProgress(message.module === (progress.binding ?? null));
    // Cold failures arrive in the OS checkpoint. A later failure must extend
    // the verified prefix without replacing its clocks or claiming counts.
    if (message.kind === "unsuccessful") {
      const current = message.operation;
      checkBinding(current);
      checkClocks(current);
      requireProgress(
        current.phase &&
          current.module &&
          Object.keys(current).every((key) =>
            [
              "module",
              "status",
              "outcome",
              "attempt",
              "phase",
              "load",
              "manager",
              "refusalLoad",
              "refusalManager",
            ].includes(key),
          ) &&
          (untimed
            ? points === 0 &&
              !operation &&
              (!verifiedPublic || current.status !== "refused")
            : points === 2 &&
              cold &&
              !reload &&
              !operation.status &&
              current.attempt === 2 &&
              current.load[0] === operation.load[0] &&
              current.manager[0] === operation.manager[0]),
      );
      progress.operation = current;
      return;
    }
    // Retain verified settings even if the worker exits before its verdict.
    if (message.kind === "rejection") {
      requireProgress(
        points === (untimed ? 0 : 2) &&
          operation?.phase &&
          operation.failedSettings === undefined &&
          typeof message.network === "boolean" &&
          (!(verifiedPublic || cold) ||
            message.settingsMismatch ||
            message.failedSettings ===
              (verifiedPublic?.publicCounts ?? cold).settings) &&
          typeof message.settingsMismatch === "boolean" &&
          (digest(message.failedSettings) ||
            (message.failedSettings === null && message.settingsMismatch)),
      );
      progress.operation = verifiedRejection(operation, message);
      return;
    }
    if (message.kind === "public") {
      requireProgress(
        untimed &&
          points === 0 &&
          !verifiedPublic &&
          !operation &&
          message.module &&
          digest(message.publicModel) &&
          Object.keys(message).every((key) =>
            [
              "caseId",
              "executionId",
              "sampleId",
              "kind",
              "module",
              "publicModel",
              "publicCounts",
            ].includes(key),
          ),
      );
      progress.verifiedPublic = {
        module: message.module,
        publicModel: message.publicModel,
        publicCounts: checkedObservation(message.publicCounts),
      };
      return;
    }
    if (message.kind === "cold") {
      requireProgress(
        timed && points === 2 && operation && !operation.status && !cold,
      );
      progress.cold = checkedObservation(message.observation);
      return;
    }
    if (message.kind === "reload") {
      checkClocks(message);
      requireProgress(
        cold &&
          !operation.status &&
          !reload &&
          points === 2 &&
          !message.phase &&
          message.load?.length === 2 &&
          message.load[0] === operation.load[0] &&
          message.manager[0] === operation.manager[0] &&
          (message.status === undefined ||
            (message.status === "mismatch" && digest(message.outcome))),
      );
      progress.reload = message;
      return;
    }
    requireProgress(message.kind === "verdict");
    checkClocks(message);
    requireProgress(Boolean(message.phase) === Boolean(operation?.phase));
    requireProgress(
      message.phase
        ? digest(message.failedSettings) ||
            (message.failedSettings === null &&
              message.reason === "settings" &&
              message.status === "mismatch")
        : message.failedSettings === undefined,
    );
    requireProgress(
      message.status === "completed" ||
        (["unsupported", "failed", "mismatch", "refused", "lost"].includes(
          message.status,
        ) &&
          digest(message.outcome)),
    );
    if (message.replayFailed !== undefined)
      requireProgress(
        untimed &&
          message.replayFailed === true &&
          message.module &&
          (["lost", "mismatch", "failed"].includes(message.status) ||
            message.reason === "missing-graph-load") &&
          message.observations?.length === 1,
      );
    if (message.status === "unsupported" && !missingLoad(message.reason))
      requireProgress(
        points === 0 &&
          !operation &&
          !verifiedPublic &&
          !message.observations &&
          !message.load &&
          !message.manager &&
          message.peak === undefined,
      );
    if (missingLoad(message.reason))
      requireProgress(
        message.status === "unsupported" &&
          message.module &&
          !message.phase &&
          !reload &&
          (message.reason === "missing-graph-load") ===
            Boolean(verifiedPublic) &&
          Boolean(message.replayFailed) === Boolean(verifiedPublic) &&
          (message.observations?.length ?? 0) ===
            Number(Boolean(verifiedPublic)) &&
          (operation
            ? timed && cold && points === 2 && message.load?.length === 1
            : points === 0 && !message.load && !message.manager),
      );
    else if (message.reason === "manager-profile")
      requireProgress(
        message.status === "mismatch" &&
          !message.phase &&
          !reload &&
          (untimed
            ? Boolean(message.observations) === Boolean(message.replayFailed)
            : !message.observations &&
              (operation
                ? cold && message.load?.length === 1
                : points === 0 && !message.load)),
      );
    else if (!untimed && !operation)
      requireProgress(
        ["unsupported", "failed"].includes(message.status) &&
          !message.load &&
          !message.phase,
      );
    if (untimed) checkPrecheck(message);
    else {
      checkMeasuredObservations(message);
      if (message.observations) {
        requireProgress(Array.isArray(message.observations));
        message.observations.forEach(checkedObservation);
      }
      requireProgress(hasComparisonEvidence(message, timed));
    }
    if (operation) {
      if (operation.status) {
        // Graph verdicts wrap the checked failure in the public model digest.
        // checkPrecheck independently verifies that wrapper and its counts.
        assert.deepEqual(message, {
          caseId: message.caseId,
          executionId: message.executionId,
          sampleId: message.sampleId,
          kind: "verdict",
          ...operation,
          ...(verifiedPublic && {
            outcome: message.outcome,
            replayDigest: operation.outcome,
            replayFailed: true,
            observations: [verifiedPublic.publicCounts],
          }),
        });
      }
      if (operation.load)
        requireProgress(
          message.load?.[0] === operation.load[0] &&
            message.manager?.[0] === operation.manager[0],
        );
    }
    if (requiresColdObservation(message)) requireProgress(cold);
    if (message.attempt === 2) requireProgress(!reload);
    if (reload || message.load?.length === 2)
      requireProgress(
        reload &&
          message.load?.length === 2 &&
          message.load[1] === reload.load[1] &&
          message.manager[1] === reload.manager[1] &&
          (!reload.status ||
            (message.status === reload.status &&
              message.outcome === reload.outcome)),
      );
    if (message.status === "completed") {
      requireProgress(
        count(message.axioms) &&
          count(message.imports) &&
          digest(message.settings) &&
          digest(message.importCounts) &&
          (!untimed || digest(message.outcome)),
      );
      requireProgress(
        points === (untimed ? 0 : 2) && (!timed || message.load?.length === 2),
      );
      if (cold)
        for (const key of Object.keys(cold))
          requireProgress(cold[key] === message[key]);
    }
    if (cold && message.observations)
      assert.deepEqual(message.observations[0], cold);
    progress.verdict = message;
  }
  return { progress, accept, guard: resolutionMonitor(requestPath) };
}
