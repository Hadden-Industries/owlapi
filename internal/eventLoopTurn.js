/**
 * Resolve after a full event-loop turn, so due timers (including
 * caller-scheduled cancellation) and ready I/O run before the continuation.
 *
 * In Node, an immediate queued from inside an immediate callback waits for
 * the next loop iteration,
 * which first runs due timers and polls I/O. That avoids the 1 ms minimum of a
 * zero-delay timer, which Windows' default 15.6 ms timer resolution can
 * stretch to a whole tick. Use Node's implementation directly since a
 * dependency may provide a global setImmediate with microtask semantics.
 */
export function eventLoopTurn() {
  const host = Reflect.get(globalThis, "process");
  const setImmediate =
    host?.release?.name === "node"
      ? host.getBuiltinModule?.("node:timers")?.setImmediate
      : undefined;
  if (setImmediate) {
    return new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
  }
  return new Promise((resolve) => globalThis.setTimeout(resolve, 0));
}
let lastWallTime;
let elapsedWallTime = 0;

/** Duration clock for the hosts that do not expose performance.now(). */
export function monotonicNow() {
  const performanceTime = globalThis.performance?.now?.();
  if (performanceTime !== undefined) return performanceTime;
  const wallTime = Date.now();
  if (lastWallTime !== undefined)
    elapsedWallTime += Math.max(0, wallTime - lastWallTime);
  lastWallTime = wallTime;
  return elapsedWallTime;
}

/** Schedule a host task after elapsed work, using the same clock before and after it. */
export class CooperativeTurn {
  #lastTurn;

  constructor(startedAt = monotonicNow()) {
    this.#lastTurn = startedAt;
  }

  due() {
    return monotonicNow() - this.#lastTurn >= 50;
  }

  reset(now = monotonicNow()) {
    this.#lastTurn = now;
  }

  async wait() {
    await eventLoopTurn();
    this.reset();
  }
}

/** Run synchronous steps until a caller actually schedules a turn. */
export function runCooperativeSteps(steps) {
  const first = steps.next();
  if (first.done) return first.value;
  return resumeSteps(steps, first);
}

async function resumeSteps(steps, step) {
  try {
    while (!step.done) step = steps.next(await step.value);
    return step.value;
  } finally {
    steps.return();
  }
}
