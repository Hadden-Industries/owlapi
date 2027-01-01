import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { sha256 } from "./comparison-evidence.mjs";
import {
  assertComparisonJavaHeap,
  comparisonJobJavaHeap,
  comparisonJobMemory,
} from "./comparison-measurement.mjs";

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

/** Project a resolved load onto the private launcher. Keep omitted flags
 * absent across JSON transfer, including ordinary Java's ergonomic heap. */
export function comparisonLoadSettings(comparisonMemory) {
  const { envelope, limits, protocol } = comparisonMemory;
  if (!["ontology", "isolated"].includes(protocol))
    throw Error("Expected comparison load memory");
  const { javaHeapMiB, javaInitialHeapMiB, javaCollector } = limits;
  return {
    comparisonMemory,
    memoryBudgetMiB: limits.windowsJobMiB,
    nodeHeapMiB: limits.nodeHeapMiB,
    ...(envelope && { envelope }),
    ...(javaHeapMiB !== null && { javaHeapMiB }),
    ...(javaInitialHeapMiB !== null && { javaInitialHeapMiB }),
    ...(javaCollector !== null && { javaCollector }),
  };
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
    inputs.map((id) =>
      Object.hasOwn(budget.fixtureEnvelopes.extraLarge, id)
        ? budget.fixtureEnvelopes.extraLarge[id]
        : budget.fixtureEnvelopes.default,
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

/** Resolve raw comparison options before defaults or child settings are added.
 * The controller still owns platform, balanced schedule and protected Job checks.
 * These are requested launch flags, never observations or a budget verdict. */
export async function resolveComparisonMemory(request, environment, inputs) {
  const protectedLoad = usesJavaRdfLoad(request, environment);
  const { envelopeName, balancedKind } = environment;
  if (
    (environment.memoryGuard !== undefined &&
      environment.memoryGuard !== true) ||
    environment.envelope !== undefined ||
    environment.comparisonBudget !== undefined ||
    environment.javaCollector !== undefined ||
    environment.javaInitialHeapMiB !== undefined ||
    (envelopeName !== undefined && typeof envelopeName !== "string") ||
    (balancedKind !== undefined &&
      !["js-js", "js-java"].includes(balancedKind)) ||
    (request.loadOnly !== undefined && typeof request.loadOnly !== "boolean")
  )
    throw Error("Expected original guarded comparison options");
  const grouped =
    request.suite === "api-benchmarks" || request.scenario === "api-benchmarks";
  if (
    (grouped && request.loadOnly) ||
    (balancedKind && (grouped || request.loadOnly))
  )
    throw Error("Incompatible comparison memory protocols");
  const protocol = grouped
    ? "grouped"
    : request.loadOnly
      ? "isolated"
      : "ontology";
  const mode =
    envelopeName !== undefined
      ? "named"
      : balancedKind
        ? "balanced"
        : "diagnostic";
  const options = {
    memoryBudgetMiB: environment.memoryBudgetMiB,
    nodeHeapMiB: environment.nodeHeapMiB,
    javaHeapMiB: environment.javaHeapMiB,
  };
  if (Object.values(options).includes(null))
    throw Error("Omit unspecified comparison memory options");
  return comparisonMemory(
    protocol,
    mode,
    { ...options, envelopeName },
    [...inputs],
    mode === "diagnostic" ? undefined : await readComparisonBudgets(),
    protectedLoad,
  );
}

function comparisonMemory(
  protocol,
  mode,
  options,
  inputs,
  policy,
  protectedLoad,
) {
  const selected =
    mode === "diagnostic" ? options : selectEnvelope(options, inputs, policy);
  const envelope = selected.envelope ?? null;
  if (
    (envelope &&
      !["standard", "constrainedHost", "javaRdfLoad"].includes(
        envelope.name,
      )) ||
    (envelope?.name === "javaRdfLoad") !== protectedLoad ||
    (protectedLoad && protocol !== "ontology")
  )
    throw Error("Unsupported comparison memory envelope");
  const { budgetMiB, nodeHeapMiB } = comparisonJobMemory(selected);
  const javaHeapMiB = comparisonJobJavaHeap(
    protocol === "isolated",
    budgetMiB,
    selected.javaHeapMiB,
  );
  assertComparisonJavaHeap(javaHeapMiB, budgetMiB);
  const grouped = protocol === "grouped";
  return Object.freeze({
    mode,
    protocol,
    envelopeName: options.envelopeName ?? null,
    requestedMemory: Object.freeze({
      jobMiB: options.memoryBudgetMiB ?? null,
      nodeHeapMiB: options.nodeHeapMiB ?? null,
      javaHeapMiB: options.javaHeapMiB ?? null,
    }),
    envelope: envelope && Object.freeze(envelope),
    limits: Object.freeze({
      windowsJobMiB: budgetMiB,
      nodeHeapMiB,
      javaHeapMiB: javaHeapMiB ?? null,
      javaInitialHeapMiB: grouped
        ? null
        : (selected.javaInitialHeapMiB ?? null),
      javaCollector: grouped ? null : (selected.javaCollector ?? null),
    }),
  });
}

// Immutable projection of the run-3 policy epoch. Never re-read the launch
// policy while replaying an archived or interrupted run. No fixture overrides
// existed in this epoch, including when a balanced prefix has no cases yet.
const replayPolicy = {
  sha256: "8ade9fc0753a22465f824b9f865cb327505fb65d45006dcc1bf23f6c67065c21",
  budget: {
    javaPeakWorkingSetComparison: Object.freeze({ maximumJsToJavaRatio: 2 }),
    fixtureEnvelopes: { default: "standard", extraLarge: {} },
    envelopes: {
      standard: replayEnvelope(4096, 2048, 512, 2048),
      constrainedHost: {
        ...replayEnvelope(1024, 384, 384, 384),
        role: "Optional control; never pooled with standard rows",
      },
      javaRdfLoad: {
        ...replayEnvelope(2048, 1408, 256, 1024),
        windowsReserveMiB: 1024,
      },
    },
  },
};

/** The archived threshold belongs to the same epoch as the launch limits. */
export function recordedPeakBudget(memory, requestedEnvelope) {
  if (
    memory?.protocol === "ontology" &&
    memory.mode === "named" &&
    requestedEnvelope === memory.envelopeName &&
    requestedEnvelope === memory.envelope?.name &&
    memory.envelope?.budgetSha256 === replayPolicy.sha256
  )
    return replayPolicy.budget.javaPeakWorkingSetComparison;
}

function replayEnvelope(
  windowsJobMiB,
  nodeHeapMiB,
  javaInitialHeapMiB,
  javaMaxHeapMiB,
) {
  return {
    windowsJobMiB,
    nodeHeapMiB,
    javaInitialHeapMiB,
    javaMaxHeapMiB,
    javaCollector: "G1",
    processorClass: "performance",
  };
}

/** Untagged historical plans have only the name and fixed launch limits. */
export function recordedComparisonLimits(name, protocol) {
  const { envelopes } = replayPolicy.budget;
  if (!Object.hasOwn(envelopes, name))
    throw Error("Unknown comparison envelope");
  const {
    windowsJobMiB,
    nodeHeapMiB,
    javaMaxHeapMiB,
    javaInitialHeapMiB,
    javaCollector,
  } = envelopes[name];
  return {
    windowsJobMiB,
    nodeHeapMiB,
    javaHeapMiB: javaMaxHeapMiB,
    ...(protocol === "ontology-load/1" && {
      javaInitialHeapMiB,
      javaCollector,
    }),
  };
}

/** JS ontology-load/1 records carry only a name. Bind it to the run-3
 * epoch on replay and verify the actual policy at selection time. */
export function recordedLoadLimits(name, selected) {
  if (name === "javaRdfLoad")
    throw Error("javaRdfLoad requires a guarded paired campaign");
  const { nodeHeapMiB, windowsJobMiB } = recordedComparisonLimits(name);
  if (
    selected &&
    (selected.name !== name ||
      selected.budgetSha256 !== replayPolicy.sha256 ||
      selected.nodeHeapMiB !== nodeHeapMiB ||
      selected.windowsJobMiB !== windowsJobMiB)
  )
    throw Error("Unexpected load envelope policy");
  return { heapMiB: nodeHeapMiB, jobMiB: windowsJobMiB };
}

/** Structural replay uses the original policy, independent of the current file.
 * The enclosing plan must independently bind the original selection and guard.
 * An internally consistent record proves neither intent nor runtime behavior. */
export function assertComparisonMemory(record) {
  const { mode, protocol, requestedMemory, envelopeName } = record;
  if (
    !["diagnostic", "balanced", "named"].includes(mode) ||
    !["ontology", "grouped", "isolated"].includes(protocol) ||
    (mode === "balanced" && protocol !== "ontology") ||
    (mode === "named"
      ? typeof envelopeName !== "string"
      : envelopeName !== null)
  )
    throw Error("Invalid comparison memory selection");
  const expected = comparisonMemory(
    protocol,
    mode,
    {
      envelopeName: envelopeName ?? undefined,
      memoryBudgetMiB: requestedMemory.jobMiB ?? undefined,
      nodeHeapMiB: requestedMemory.nodeHeapMiB ?? undefined,
      javaHeapMiB: requestedMemory.javaHeapMiB ?? undefined,
    },
    [],
    replayPolicy,
    envelopeName === "javaRdfLoad",
  );
  if (!isDeepStrictEqual(record, expected))
    throw Error("Inconsistent comparison memory settings");
  return expected;
}

/** Recheck launch intent against independent options, including omitted flags. */
export async function replayComparisonMemory(
  record,
  request,
  environment,
  inputs,
) {
  const expected = await resolveComparisonMemory(request, environment, inputs);
  if (!isDeepStrictEqual(record, expected))
    throw Error("Comparison memory differs from the original request");
  return expected;
}
