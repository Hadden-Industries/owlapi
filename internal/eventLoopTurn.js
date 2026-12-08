/**
 * Resolve after a full event-loop turn, so due timers (including
 * caller-scheduled cancellation) and ready I/O run before the continuation.
 *
 * Where the host provides setImmediate (Node.js, Deno, Bun), an immediate
 * queued from inside an immediate callback waits for the next loop iteration,
 * which first runs due timers and polls I/O. That avoids the 1 ms minimum of a
 * zero-delay timer, which Windows' default 15.6 ms timer resolution can
 * stretch to a whole tick. Elsewhere a zero-delay timer provides the turn.
 */
export function eventLoopTurn() {
  const setImmediate = Reflect.get(globalThis, "setImmediate");
  if (typeof setImmediate === "function") {
    return new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
  }
  return new Promise((resolve) => globalThis.setTimeout(resolve, 0));
}
