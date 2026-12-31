import { open, readFile } from "node:fs/promises";
import { cpus, arch, release } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import {
  backgroundActivity,
  backgroundCpuProtocol,
} from "../owlapi-reference/comparison-measurement.mjs";
import { observeProcessQos } from "./process-qos.mjs";

/** Observe the effective platform settings and retain only the native
 * accounting intervals needed by the next worker. Linux has no Windows Job. */
export async function measurementHost({
  measurementHostPath,
  nodeHeapMiB,
  memoryBudgetMiB,
}) {
  const environment = {
    platform: process.platform,
    release: release(),
    arch: arch(),
    cpu: cpus()[0].model,
    runtime: process.version,
    heapMiB: nodeHeapMiB,
    qos: await observeProcessQos(),
    clock: "source-through-load",
    sampler: "peak-working-set",
    compileCache: false,
  };
  if (process.platform === "linux") {
    const status = await readFile("/proc/self/status", "utf8");
    const affinity = /^Cpus_allowed_list:\s*(.+)$/mu.exec(status)?.[1];
    const power = await readFile(
      "/sys/firmware/acpi/platform_profile",
      "utf8",
    ).then(
      (text) => text.trim(),
      () => null,
    );
    return {
      environment: {
        ...environment,
        jobMiB: null,
        affinity: affinity ?? "unavailable",
        power: power || "unavailable",
      },
      outside: async () => null,
    };
  }
  let offset = 0;
  let remainder = "";
  const events = [];
  // The launcher flushes JSONL through a FileShare.Read handle. Read only new bytes,
  // deferring a partial line while the producer finishes writing it.
  async function poll() {
    const handle = await open(measurementHostPath, "r");
    try {
      const buffer = Buffer.alloc(65536);
      for (;;) {
        const { bytesRead } = await handle.read(
          buffer,
          0,
          buffer.length,
          offset,
        );
        if (!bytesRead) break;
        offset += bytesRead;
        const lines = (remainder + buffer.toString("utf8", 0, bytesRead)).split(
          "\n",
        );
        remainder = lines.pop();
        for (const line of lines) events.push(JSON.parse(line));
      }
    } finally {
      await handle.close();
    }
  }
  await poll();
  const [start, admission] = events;
  if (
    start?.kind !== "start" ||
    start.intervalMs !== 1000 ||
    admission?.kind !== "admission" ||
    admission.status !== "admitted" ||
    admission.budgetMiB !== memoryBudgetMiB ||
    Number(process.env.OWLAPI_COMPARISON_JOB_MIB) !== memoryBudgetMiB ||
    Number(process.env.OWLAPI_COMPARISON_NODE_HEAP_MIB) !== nodeHeapMiB
  )
    throw Error("No matching Windows Job admission");
  return {
    environment: {
      ...environment,
      jobMiB: admission.budgetMiB,
      affinity: admission.processor?.appliedMask ?? "unavailable",
      power: admission.powerPlan ?? "unavailable",
    },
    async outside(startedAtMs, finishedAtMs) {
      // A periodic sample after the end bounds this window. A final event
      // belongs to the whole Job and cannot exist while the controller runs.
      const end = finishedAtMs + 1;
      const deadline = performance.now() + 2 * start.intervalMs;
      try {
        for (;;) {
          await poll();
          const last = events.at(-1);
          if (!Number.isSafeInteger(last.cpu?.accountingSampleStartedAtMs))
            return null;
          if (last.cpu.accountingSampleStartedAtMs >= end) break;
          if (performance.now() >= deadline) return null;
          await delay(50);
        }
        if (
          !(startedAtMs >= admission.cpu?.accountingSampleFinishedAtMs) ||
          finishedAtMs < startedAtMs ||
          events.slice(2).some((event) => event.kind !== "periodic")
        )
          return null;
        const activity = backgroundActivity(
          "off",
          events,
          [{ startedAtMs, finishedAtMs }],
          backgroundCpuProtocol,
        );
        const {
          meanCorePercent,
          peakCorePercent,
          intervals,
          coveredIntervals,
        } = activity;
        return coveredIntervals
          ? [
              meanCorePercent,
              peakCorePercent,
              (100 * coveredIntervals) / intervals,
            ]
          : null;
      } finally {
        // Keep the latest observation as the preceding sample for the next window.
        if (events.length > 3) events.splice(2, events.length - 3);
      }
    },
  };
}
