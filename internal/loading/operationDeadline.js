import {
  abortReason,
  awaitAbortableOperation,
} from "./awaitAbortableOperation.js";
import { monotonicNow } from "../eventLoopTurn.js";
import { ResourceLimitError } from "../../io/errors.js";

/** Schedule only the remaining duration, including deadlines beyond one native timer. */
export function scheduleOperationDeadline(timeoutMilliseconds, callback) {
  if (!Number.isFinite(timeoutMilliseconds)) return () => {};
  const expiresAt = monotonicNow() + timeoutMilliseconds;
  let timer;
  const schedule = () => {
    const remaining = expiresAt - monotonicNow();
    if (remaining <= 0) callback();
    else timer = setTimeout(schedule, Math.min(remaining, 2147483647));
  };
  schedule();
  return () => clearTimeout(timer);
}

/** Adapt caller and reader signals to one timed acquisition. */
export function documentAcquisitionScope(
  config,
  signals,
  deadlineError = () =>
    new ResourceLimitError("The document acquisition deadline was exceeded", {
      resource: "deadline",
      limit: config.timeoutMs,
    }),
) {
  const controller = new AbortController();
  const listeners = new Map();
  for (const signal of new Set(signals.filter(Boolean))) {
    const abort = () =>
      controller.abort(
        abortReason(signal, "The document acquisition was aborted"),
      );
    if (signal.aborted) abort();
    else {
      signal.addEventListener("abort", abort, { once: true });
      listeners.set(signal, abort);
    }
  }
  const cancelDeadline = scheduleOperationDeadline(config.timeoutMs, () =>
    controller.abort(deadlineError()),
  );
  return {
    signal: controller.signal,
    // Start host work only while this operation still owns its decision.
    async run(operation) {
      controller.signal.throwIfAborted();
      const value = await awaitAbortableOperation(
        operation(),
        controller.signal,
      );
      controller.signal.throwIfAborted();
      return value;
    },
    close(abort = false) {
      cancelDeadline();
      if (abort) controller.abort();
      for (const [signal, listener] of listeners)
        signal.removeEventListener?.("abort", listener);
    },
  };
}
