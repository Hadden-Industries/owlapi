import { cpus } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

// Repeated measurement with median aggregation defends against random,
// short-lived noise. It does not defend against sustained contention, which
// inflates every run by a similar factor and therefore produces a tight spread
// that reads as a high-quality signal. This guard is the pre-flight check that
// the machine is actually quiet before any measurement is trusted.
const DEFAULT_MAX_BUSY_FRACTION = 0.1;
const DEFAULT_SAMPLE_MS = 500;
export {
  evaluateBoundedDetectionGate,
  evaluateBoundedDetectionScale,
} from "./owlapi-reference/comparison-statistics.mjs";

const totals = (snapshot) =>
  snapshot.reduce(
    (accumulator, { times }) => {
      const busy = times.user + times.nice + times.sys + times.irq;
      return {
        busy: accumulator.busy + busy,
        total: accumulator.total + busy + times.idle,
      };
    },
    { busy: 0, total: 0 },
  );

function fraction(before, after, unavailable) {
  const start = totals(before);
  const end = totals(after);
  const elapsed = end.total - start.total;
  return elapsed <= 0 ? unavailable : (end.busy - start.busy) / elapsed;
}

export const cpuBusyFraction = (before, after) => fraction(before, after, 0);

async function activity(
  {
    maxBusyFraction = DEFAULT_MAX_BUSY_FRACTION,
    readCpus = cpus,
    sampleMs = DEFAULT_SAMPLE_MS,
  } = {},
  strict = false,
) {
  const before = readCpus();
  await delay(sampleMs);
  const after = readCpus();
  const busyFraction = fraction(before, after, strict ? NaN : 0);
  if (
    strict &&
    (before.length !== after.length ||
      !Number.isFinite(busyFraction) ||
      busyFraction < 0 ||
      busyFraction > 1)
  )
    throw Error("Missing CPU activity evidence");
  return {
    busyFraction,
    refused: busyFraction > maxBusyFraction,
    maxBusyFraction,
    sampleMs,
  };
}

// DEC-129 retains a refused observation separately from quiet measurements.
// An unavailable observation cannot establish quiet activity.
export async function observeMachineActivity({ readCpus, sampleMs } = {}) {
  const { busyFraction, refused } = await activity(
    { readCpus, sampleMs },
    true,
  );
  return { busyFraction, refused };
}

export const assertQuiescentMachine = async (options) => {
  const { busyFraction, refused, maxBusyFraction, sampleMs } =
    await activity(options);
  if (refused) {
    throw new Error(
      [
        `The machine is not idle: ${(busyFraction * 100).toFixed(1)}% of processor time was busy`,
        `over ${sampleMs} ms, above the ${(maxBusyFraction * 100).toFixed(1)}% limit.`,
        "Stop other benchmarks, test runs, builds and bulk file scans, then measure again.",
        "A contaminated run inflates wall time by a factor that looks exactly like a regression.",
      ].join(" "),
    );
  }
};
