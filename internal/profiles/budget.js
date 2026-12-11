import { ResourceLimitError } from "../../io/errors.js";
import { defaultBehaviorProfileDefinition } from "../behavior/ontologyBehaviorContext.js";
import {
  CooperativeTurn,
  eventLoopTurn,
  monotonicNow,
} from "../eventLoopTurn.js";
import { abortReason } from "../loading/awaitAbortableOperation.js";

const defaults = Object.freeze({
  ...defaultBehaviorProfileDefinition.computationResourcePolicy
    .owlProfileLimits,
  timeoutMs: null,
  sourceAssessment: false,
  signal: undefined,
});
const aborted = Object.getOwnPropertyDescriptor(
  AbortSignal.prototype,
  "aborted",
).get;

export const createProfileBudget = (
  options = {},
  behaviorProfileDefinition = defaultBehaviorProfileDefinition,
) => {
  if (!options || typeof options !== "object" || Array.isArray(options))
    throw new TypeError("Profile options must be an object");
  const policy = behaviorProfileDefinition.computationResourcePolicy;
  const configuration = { ...defaults, ...policy.owlProfileLimits };
  for (const key of Reflect.ownKeys(options)) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!Object.hasOwn(defaults, key) || !Object.hasOwn(descriptor, "value"))
      throw new TypeError("Unknown or accessor profile option");
    configuration[key] = descriptor.value;
  }
  for (const key of [
    "maxWork",
    "maxDepth",
    "maxNumericDigits",
    "maxLiteralLength",
    "timeoutMs",
  ]) {
    if (key === "timeoutMs" && configuration[key] === null) continue;
    if (policy.usesJavaProviderDefaults && configuration[key] === Infinity)
      continue;
    if (!Number.isSafeInteger(configuration[key]) || configuration[key] < 0)
      throw new TypeError(`${key} must be a nonnegative safe integer`);
  }
  if (typeof configuration.sourceAssessment !== "boolean")
    throw new TypeError("sourceAssessment must be boolean");
  if (configuration.signal !== undefined) {
    try {
      aborted.call(configuration.signal);
    } catch {
      throw new TypeError("signal must be an AbortSignal");
    }
  }
  Object.freeze(configuration);
  const started = monotonicNow();
  const turn = new CooperativeTurn(started);
  let work = 0;
  let yieldChecks = 0;
  let cancellation;
  const maxWork = configuration.maxWork;
  const signal = configuration.signal;
  const timeoutMs = configuration.timeoutMs;
  const check =
    signal === undefined && timeoutMs === null
      ? maxWork === Infinity
        ? () => {}
        : (amount = 1) => {
            work += amount;
            if (work > maxWork)
              throw new ResourceLimitError("OWL profile work limit exceeded", {
                resource: "profileWork",
                limit: maxWork,
              });
          }
      : (amount = 1) => {
          work += amount;
          if (signal !== undefined && aborted.call(signal)) {
            cancellation = {
              reason: abortReason(signal, "Profile check aborted"),
            };
            throw cancellation.reason;
          }
          if (work > maxWork)
            throw new ResourceLimitError("OWL profile work limit exceeded", {
              resource: "profileWork",
              limit: maxWork,
            });
          if (timeoutMs !== null && monotonicNow() - started > timeoutMs)
            throw new ResourceLimitError("OWL profile deadline exceeded", {
              resource: "profileTimeoutMs",
              limit: timeoutMs,
            });
        };
  // Sample the clock once per 256 synchronous steps; yielding is time-based.
  const shouldYield = () => {
    yieldChecks = (yieldChecks + 1) % 256;
    return yieldChecks === 0 && turn.due();
  };
  const yieldTurn = async () => {
    await eventLoopTurn();
    turn.reset();
    check(0);
  };
  const checkpoint = async (amount = 1) => {
    check(amount);
    // Yield for elapsed work, not every small batch: timer clamping otherwise
    // dominates large assessments. Keep all work/depth and deadline checks.
    if (turn.due()) {
      await yieldTurn();
    }
  };
  const checkpointSync = (amount = 1) => {
    check(amount);
    if (turn.due()) {
      return yieldTurn();
    }
    return undefined;
  };
  const depth = (observed) => {
    check(0);
    if (observed > configuration.maxDepth)
      throw new ResourceLimitError("OWL profile depth limit exceeded", {
        resource: "profileDepth",
        limit: configuration.maxDepth,
      });
  };
  return {
    configuration,
    isCancellation: (cause) =>
      cancellation !== undefined && Object.is(cancellation.reason, cause),
    check,
    checkpoint,
    checkpointSync,
    depth,
    shouldYield,
    yieldTurn,
  };
};
