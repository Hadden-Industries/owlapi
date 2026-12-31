import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";

/** Bind post-checkpoint evidence to the exact failed operation, including
 * its typed diagnostics. Never promote a partial load to an observation. */
export function verifiedRejection(
  operation,
  { failedSettings, settingsMismatch, network },
) {
  return {
    ...operation,
    failedSettings,
    outcome: comparisonIdentity({
      failure: operation.outcome,
      failedSettings,
      settingsMismatch,
      network,
    }),
    ...((network || settingsMismatch) && { status: "mismatch" }),
    ...(settingsMismatch && { reason: "settings" }),
  };
}

/** Only local checks assign verification codes. Package errors remain opaque. */
export class VerificationError extends Error {
  #code;
  constructor(code, message) {
    super(message);
    this.#code = code;
  }

  static codeOf(error) {
    return error && typeof error === "object" && #code in error
      ? error.#code
      : null;
  }
}

/** Only graph replay can retain a prior public observation at precheck. */
export function missingLoad(reason) {
  return reason === "missing-public-load" || reason === "missing-graph-load";
}

/** A binding can be absent only before the public API has loaded. Worker
 * verdicts use failed, while stored process failures distinguish the exit. */
export function hasExpectedBinding(
  { module, status, reason, observations },
  resolvedModule,
) {
  if (module !== null)
    return typeof resolvedModule === "string" && module === resolvedModule;
  return (
    !missingLoad(reason) &&
    !observations &&
    (["unsupported", "failed", "crashed", "timeout"].includes(status) ||
      (status === "lost" && reason === "launch"))
  );
}

/** Before a recorded operation, an exit or preparation refusal can precede
 * import. Later operations and OS sampling already require a bound module. */
export function needsBindingObservation({ reason, peak, load }) {
  return (
    ["process", "deadline", "prepare"].includes(reason) &&
    (peak?.length ?? 0) < 2 &&
    !load?.length
  );
}

/** Keep the independent trial failure bound to the exact observed prefix. */
export function trialOutcome(trialFailure, observations) {
  return comparisonIdentity({ trialFailure, observations });
}

/** Only the controller has the precheck. Worker comparisons use the reload
 * against the cold load, or report a separate trial failure with its digest. */
export function hasComparisonEvidence(row, timed, expected) {
  const { status, reason, load, manager, observations, phase, failedSettings } =
    row;
  const { trialFailure } = row;
  if (
    trialFailure !== undefined &&
    (phase || status !== "mismatch" || reason !== "settings")
  )
    return false;
  if (phase && reason === "settings")
    return status === "mismatch" && failedSettings !== undefined;
  if (status !== "mismatch" || !["counts", "settings"].includes(reason))
    return true;
  const clocks = load?.length ?? 0;
  if (
    !Array.isArray(observations) ||
    clocks !== (manager?.length ?? 0) ||
    observations.length !== (timed ? clocks : 1) ||
    !observations.length
  )
    return false;
  // Trial checks precede the comparison and may stop even the first load.
  if (trialFailure !== undefined)
    return (
      typeof trialFailure === "string" &&
      /^[a-f0-9]{64}$/u.test(trialFailure) &&
      row.outcome === trialOutcome(trialFailure, observations)
    );
  if (timed && clocks !== 2) return false;
  return completedLoadDifference(observations, expected) === reason;
}

/** The after checkpoint carries a completed clock pair for an unphased
 * timed load, before the OS query and any subsequent verdict or exit. */
export function coldCheckpointClockPairs(timed, phase) {
  return Number(timed && !phase);
}

/** A second attempt, even one that never completes, presupposes a verified first load. */
export function requiresColdObservation({ attempt, load }) {
  return attempt === 2 || load?.length === 2;
}

/** Use the same comparison across processes and between first load and reload. */
export function loadDifference(sample, expected) {
  if (sample.settings !== expected.settings) return "settings";
  if (
    sample.axioms !== expected.axioms ||
    sample.imports !== expected.imports ||
    sample.importCounts !== expected.importCounts
  )
    return "counts";
  return null;
}

/** The worker compares loads first. Only matching loads (or a single peak
 * observation) reach the controller's comparison with the precheck. */
function completedLoadDifference([cold, reload], expected) {
  return (
    (reload && loadDifference(reload, cold)) ??
    (expected && loadDifference(cold, expected))
  );
}
