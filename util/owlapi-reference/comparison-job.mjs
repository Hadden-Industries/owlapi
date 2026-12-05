import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const launcher = fileURLToPath(
  new URL("./run-comparison-job.ps1", import.meta.url),
);

export async function runWindowsComparisonJob(
  request,
  environment,
  worker,
  observeHost,
) {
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
          "-NodeHeapMiB",
          String(nodeHeapMiB),
          "-ParentProcessId",
          String(process.pid),
          ...(process.execArgv.includes("--expose-gc") ? ["-ExposeGc"] : []),
        ],
        { windowsHide: true, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
      ),
    observeHost,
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

async function comparisonChild(request, environment, launch, observeHost) {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-comparison-job-"));
  let launchState = "interrupted";
  try {
    const path = join(directory, "request.json");
    await writeFile(
      path,
      JSON.stringify({
        request,
        environment: {
          ...environment,
          localSeeds: [...(environment.localSeeds ?? [])],
        },
      }) + "\n",
      { flag: "wx" },
    );
    const { stderr } = await launch(path);
    try {
      const result = JSON.parse(
        await readFile(join(directory, "result.json"), "utf8"),
      );
      launchState = "exited";
      return result;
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
    try {
      if (observeHost) {
        const observations = await readFile(
          join(directory, "host-observations.jsonl"),
          "utf8",
        ).catch((error) => {
          if (error.code !== "ENOENT") throw error;
          return "";
        });
        await observeHost(observations, launchState);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
