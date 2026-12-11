/** Settle the caller promptly when a host operation cannot itself be cancelled.
 * The operation must check the signal before any later access and dispose any
 * acquired resource. Both late fulfillment and rejection remain observed.
 */
export const awaitAbortableOperation = (operation, signal) =>
  new Promise((resolve, reject) => {
    let subscribed = !signal.aborted;
    function cleanup() {
      if (!subscribed) return;
      subscribed = false;
      signal.removeEventListener?.("abort", onAbort);
    }
    function onAbort() {
      cleanup();
      reject(abortReason(signal, "The operation was aborted"));
    }
    if (subscribed) signal.addEventListener("abort", onAbort, { once: true });
    else onAbort();
    Promise.resolve(operation).then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error) => {
        cleanup();
        reject(error);
      },
    );
  });
const nativeAbortReason = Object.getOwnPropertyDescriptor(
  globalThis.AbortSignal?.prototype ?? {},
  "reason",
)?.get;

/** Preserve every supplied cause, including falsy cancellation reasons. */
export function abortReason(signal, message) {
  let reason;
  try {
    reason = nativeAbortReason?.call(signal);
  } catch {
    // Event-only wrappers may have no native AbortSignal state.
  }
  if (reason === undefined) {
    try {
      reason = signal?.reason;
    } catch {
      // Some forwarding wrappers expose their cause only via throwIfAborted.
    }
  }
  if (reason !== undefined) return reason;
  if (typeof signal?.throwIfAborted === "function") {
    try {
      signal.throwIfAborted();
    } catch (cause) {
      if (cause !== undefined) return cause;
    }
  }
  return new DOMException(message, "AbortError");
}
