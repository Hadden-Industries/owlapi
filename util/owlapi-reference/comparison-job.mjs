import {
  assertBalancedRoster,
  balancedLoadPlan,
} from "./comparison-blocks.mjs";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";
import {
  usesJavaRdfLoad,
  selectComparisonEnvelope,
} from "./comparison-envelopes.mjs";

const execute = promisify(execFile);
const launcher = fileURLToPath(
  new URL("./run-comparison-job.ps1", import.meta.url),
);

/** Recheck the frozen profile on both sides of the worker boundary. */
async function assertJavaRdfLoadEnvelope(environment) {
  const selected = await selectComparisonEnvelope(environment, []);
  if (
    !isDeepStrictEqual(environment.envelope, selected.envelope) ||
    selected.envelope.windowsJobMiB !== 2048 ||
    selected.envelope.windowsReserveMiB !== 1024 ||
    environment.memoryBudgetMiB !== selected.memoryBudgetMiB ||
    environment.nodeHeapMiB !== selected.nodeHeapMiB ||
    environment.javaInitialHeapMiB !== selected.javaInitialHeapMiB ||
    environment.javaHeapMiB !== selected.javaHeapMiB ||
    environment.javaCollector !== selected.javaCollector
  )
    throw Error(
      "The javaRdfLoad Job requires the selected comparison envelope",
    );
}

/** Run workers bypass campaign configuration, so verify their actual schedule. */
export async function assertJavaRdfLoadJob(request, environment) {
  if (!usesJavaRdfLoad(request, environment))
    throw Error("Missing javaRdfLoad selection");
  await assertJavaRdfLoadEnvelope(environment);
  if (request.action !== "run" || request.jsPerformanceOnly === true) return;
  const plan = environment.balanced?.plan;
  if (
    plan?.kind !== "js-js" ||
    plan.metric !==
      (environment.sourceTiming ? "sourceToLoadNanos" : "wallNanos") ||
    (environment.sourceTiming &&
      environment.sourceTiming.clock !== "source-through-load")
  )
    throw Error(
      "javaRdfLoad requires a resolved balanced JS/JS plan for the selected clock",
    );
  assertBalancedRoster(plan);
  if (!isDeepStrictEqual(plan, balancedLoadPlan(plan)))
    throw Error("Invalid balanced comparison plan");
}

/** Preparation is a protected worker action only for this explicit campaign. */
export async function isProtectedPreparation(request, environment) {
  if (request.action !== "prepare" || !usesJavaRdfLoad(request, environment))
    return false;
  await assertJavaRdfLoadEnvelope(environment);
  return true;
}

export async function runWindowsComparisonJob(request, environment, worker) {
  const javaRdfLoad = usesJavaRdfLoad(request, environment);
  if (javaRdfLoad) await assertJavaRdfLoadJob(request, environment);
  const budgetMiB = environment.memoryBudgetMiB ?? 3072;
  if (
    !Number.isSafeInteger(budgetMiB) ||
    budgetMiB < 256 ||
    budgetMiB > 65_536
  ) {
    throw new Error("Comparison memory budget must be 256 to 65536 MiB");
  }
  const nodeHeapMiB = environment.nodeHeapMiB ?? Math.floor(budgetMiB / 2);
  if (
    !Number.isSafeInteger(nodeHeapMiB) ||
    nodeHeapMiB < 64 ||
    nodeHeapMiB >= budgetMiB
  ) {
    throw new Error(
      "Node heap must be at least 64 MiB and smaller than the comparison job budget",
    );
  }
  if (!process.env.SystemRoot)
    throw new Error("Windows system PowerShell is unavailable");
  const javaHeapMiB =
    environment.javaHeapMiB ??
    (request.loadOnly ? Math.floor(budgetMiB / 2) : undefined);
  if (
    request.loadOnly &&
    (!Number.isSafeInteger(javaHeapMiB) ||
      javaHeapMiB < 64 ||
      javaHeapMiB >= budgetMiB)
  )
    throw new Error("Java heap must fit within the isolated load memory job");
  const powershell = join(
    process.env.SystemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  return comparisonChild(
    request,
    { ...environment, memoryBudgetMiB: budgetMiB, nodeHeapMiB, javaHeapMiB },
    (path) =>
      execute(
        powershell,
        [
          "-NoProfile",
          "-NonInteractive",
          "-File",
          launcher,
          "-NodeExecutable",
          process.execPath,
          "-Worker",
          worker,
          "-RequestFile",
          path,
          "-BudgetMiB",
          String(budgetMiB),
          ...(javaRdfLoad ? ["-JavaRdfLoad"] : []),
          "-NodeHeapMiB",
          String(nodeHeapMiB),
          "-ParentProcessId",
          String(process.pid),
          ...(environment.measurementHostPath
            ? ["-HostObservationPath", environment.measurementHostPath]
            : []),
          ...(process.execArgv.includes("--expose-gc") ? ["-ExposeGc"] : []),
        ],
        { windowsHide: true, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
      ),
    javaRdfLoad ? assertJavaRdfLoadJob : undefined,
  );
}

/** Warm API calls run inside the controller; apply the requested heap before any candidate code is imported. */
export function runNodeHeapComparison(request, environment, worker) {
  const flag = comparisonNodeHeapFlag(environment.nodeHeapMiB);
  return comparisonChild(request, environment, (path) =>
    execute(
      process.execPath,
      [
        ...(process.execArgv.includes("--expose-gc") ? ["--expose-gc"] : []),
        flag,
        worker,
        "--node-heap-comparison",
        path,
      ],
      {
        windowsHide: true,
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
        env: {
          ...process.env,
          NODE_OPTIONS: [process.env.NODE_OPTIONS, flag]
            .filter(Boolean)
            .join(" "),
        },
      },
    ),
  );
}

export function comparisonNodeHeapFlag(heap) {
  if (!Number.isSafeInteger(heap) || heap < 64)
    throw Error("Node heap must be an integer of at least 64 MiB");
  return "--max-old-space-size=" + heap;
}

async function comparisonChild(request, environment, launch, validateWire) {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-comparison-job-"));
  try {
    const path = join(directory, "request.json");
    const payload =
      JSON.stringify({
        request,
        environment: {
          ...environment,
          localSeeds: [...(environment.localSeeds ?? [])],
        },
      }) + "\n";
    // JSON can omit inherited selectors or replace a plan through toJSON.
    if (validateWire) {
      const wire = JSON.parse(payload);
      await validateWire(wire.request, wire.environment);
    }
    await writeFile(path, payload, { flag: "wx" });
    const { stderr } = await launch(path);
    try {
      return JSON.parse(await readFile(join(directory, "result.json"), "utf8"));
    } catch (cause) {
      throw new Error(
        stderr.trim() ||
          "The worker exited without completing its comparison report. Check the attempt directory for completed case receipts.",
        { cause },
      );
    }
  } catch (error) {
    const diagnostic = error.stderr?.trim() || error.message;
    throw new Error(
      `Comparison memory job failed: ${diagnostic.slice(0, 4096)}`,
      { cause: error },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
