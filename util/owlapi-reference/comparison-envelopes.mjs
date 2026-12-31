import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { sha256 } from "./comparison-evidence.mjs";

const file = new URL(
  "../../docs/performance/java-js-memory-budgets.json",
  import.meta.url,
);

/** Only performance attempts have a campaign measurement plan. */
export function measuresCampaign(request, environment) {
  return (
    request.suite === "paired-corpus" &&
    request.measurements?.includes("performance") &&
    Boolean(environment.campaignDirectory || environment.campaignAttempt)
  );
}

/** Check the opt-in before dispatch and again for direct Windows Job callers. */
export function usesJavaRdfLoad(request, environment) {
  if (
    environment.envelopeName !== "javaRdfLoad" &&
    environment.envelope?.name !== "javaRdfLoad"
  )
    return false;
  if (
    environment.envelopeName !== "javaRdfLoad" ||
    process.platform !== "win32" ||
    environment.memoryGuard === false ||
    !["prepare", "run", "verify"].includes(request.action) ||
    !measuresCampaign(request, environment) ||
    !Array.isArray(request.measurements) ||
    request.loadOnly ||
    (request.scenario !== undefined && request.scenario !== "direct-load") ||
    (request.imports !== undefined && request.imports !== "mapped") ||
    !(request.jsPerformanceOnly === true
      ? !environment.balancedKind &&
        !environment.balanced &&
        !environment.balancedPilot &&
        !environment.pilotAttempt &&
        environment.balancedBlocks === undefined
      : !request.jsPerformanceOnly &&
        environment.balancedKind === "js-js" &&
        (environment.campaignPacked || environment.candidateDirectory))
  )
    throw Error(
      "javaRdfLoad requires a guarded Windows paired-corpus JS-only or balanced JS/JS measurement",
    );
  if (request.plannedCases !== undefined)
    throw Error("javaRdfLoad does not support plannedCases filtering");
  // A JSON worker request would silently discard caller-controlled acquisition.
  if (request.action !== "verify") {
    const callback =
      environment.fetchImpl !== undefined
        ? "fetchImpl"
        : Object.keys(environment).find(
            (key) => typeof environment[key] === "function",
          );
    if (callback !== undefined)
      throw Error(
        "Protected javaRdfLoad requires serializable options and cannot transfer " +
          callback +
          " to the Windows Job",
      );
  }
  return true;
}

/** Read the budget original independently of the parser regression budget. */
export async function readComparisonBudgets() {
  const bytes = await readFile(file);
  const budget = JSON.parse(bytes);
  if (
    budget.schemaVersion !== 1 ||
    !Number.isFinite(
      budget.javaPeakWorkingSetComparison?.maximumJsToJavaRatio,
    ) ||
    budget.javaPeakWorkingSetComparison.maximumJsToJavaRatio <= 0
  )
    throw Error("Unsupported Java comparison budget");
  return { budget, sha256: sha256(bytes) };
}

/** Freeze a named envelope and its exact policy bytes before setting child limits. */
export async function selectComparisonEnvelope(environment, inputs) {
  return selectEnvelope(environment, inputs, await readComparisonBudgets());
}

/** Select limits for an independently verified subject. Historical source pins
 * are provenance, never permission to substitute the live measurement runtime. */
export async function selectPreserveLoadEnvelope(request) {
  const { protocol, source } = request;
  if (
    protocol !== "preserve-load/1" ||
    !["npm", "archive", "signed-source"].includes(source) ||
    !isDeepStrictEqual(request, { protocol, source }) ||
    process.platform !== "win32" ||
    process.arch !== "x64"
  )
    throw Error("Expected guarded preserve-load/1 subject on Windows x64");
  const pin = await readFile(
    new URL("../../.node-version", import.meta.url),
    "utf8",
  );
  const node = "v" + pin.trim();
  if (node !== "v26.15.1" || process.version !== node)
    throw Error("Expected pinned Node for preserve-load/1");

  const policy = await readComparisonBudgets();
  const setting = policy.budget.protocols?.[protocol];
  if (
    !isDeepStrictEqual(setting, {
      controller: "standard",
      worker: { nodeHeapMiB: 512, exposeGc: true },
    })
  )
    throw Error("Unsupported preserve-load/1 budget");
  const { envelope } = selectEnvelope(
    { envelopeName: setting.controller },
    [],
    policy,
  );
  if (
    envelope.windowsJobMiB !== 4096 ||
    envelope.nodeHeapMiB !== 2048 ||
    Object.hasOwn(envelope, "windowsReserveMiB")
  )
    throw Error("Expected standard Windows Job for preserve-load/1");
  return Object.freeze({
    protocol,
    source,
    node,
    platform: process.platform,
    arch: process.arch,
    controller: Object.freeze(envelope),
    worker: Object.freeze(setting.worker),
  });
}

function selectEnvelope(environment, inputs, { budget, sha256 }) {
  const automatic = new Set(
    inputs.map(
      (id) =>
        budget.fixtureEnvelopes.extraLarge[id] ??
        budget.fixtureEnvelopes.default,
    ),
  );
  if (!environment.envelopeName && automatic.size > 1)
    throw Error("Select one fixture envelope per measurement campaign");
  const name =
    environment.envelopeName ??
    [...automatic][0] ??
    budget.fixtureEnvelopes.default;
  const envelope = Object.hasOwn(budget.envelopes, name)
    ? budget.envelopes[name]
    : null;
  if (
    !envelope ||
    envelope.processorClass !== "performance" ||
    envelope.javaCollector !== "G1"
  )
    throw Error("Unknown or unsupported comparison envelope: " + name);
  const values = {
    memoryBudgetMiB: envelope.windowsJobMiB,
    nodeHeapMiB: envelope.nodeHeapMiB,
    javaHeapMiB: envelope.javaMaxHeapMiB,
    javaInitialHeapMiB: envelope.javaInitialHeapMiB,
  };
  if (
    Object.values(values).some(
      (value) => !Number.isSafeInteger(value) || value < 64,
    ) ||
    values.memoryBudgetMiB <=
      Math.max(values.javaHeapMiB, values.nodeHeapMiB) ||
    values.javaInitialHeapMiB > values.javaHeapMiB
  )
    throw Error("Invalid heap limits in the comparison budget");
  for (const [key, value] of Object.entries(values))
    if (environment[key] !== undefined && environment[key] !== value)
      throw Error(
        "A manual heap or Job value conflicts with the selected envelope",
      );
  return {
    ...environment,
    ...values,
    javaCollector: envelope.javaCollector,
    envelope: { name, budgetSha256: sha256, ...envelope },
    comparisonBudget: budget.javaPeakWorkingSetComparison,
  };
}
