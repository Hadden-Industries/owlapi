import {
  comparisonCampaignPaths,
  currentComparisonRevision,
} from "./comparison-campaign.mjs";
import { jsonEquals } from "../../scripts/canonical-json.mjs";
import { comparisonCases } from "./comparison-cases.mjs";
import {
  comparisonIdentity,
  currentHarnessIdentity,
  sha256,
} from "./comparison-evidence.mjs";
import { planJavaLoadSeries } from "./comparison-performance.mjs";
import {
  assertMeasurementEnvelope,
  backgroundCpuProtocol,
  normalizeBackgroundCpuLimit,
  plannedLoadWorkers,
} from "./comparison-measurement.mjs";
import {
  assertBalancedRoster,
  balancedPilotDesign,
  balancedLoadPlan,
} from "./comparison-blocks.mjs";
import { execFile } from "node:child_process";
import { lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";
import {
  measuresCampaign,
  usesJavaRdfLoad,
  selectComparisonEnvelope,
} from "./comparison-envelopes.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
/** Apply the shared sampling defaults before freezing the launch. */
export function measurementProtocol(environment) {
  const protocol = {
    coldSamples: 3,
    warmups: 2,
    repetitions: 5,
    ...environment.performanceProtocol,
  };
  const { coldSamples, warmups, repetitions } = protocol;
  if (
    ![coldSamples, warmups, repetitions].every(Number.isSafeInteger) ||
    coldSamples < 1 ||
    warmups < 0 ||
    repetitions < 1 ||
    (environment.envelopeName === "javaRdfLoad" &&
      Object.keys(protocol).length !== 3)
  )
    throw Error("Invalid comparison measurement sampling counts");
  return protocol;
}

/** Bind both variants to one transport for the selected syntax and clock. */
export function balancedTransport(entry, choice) {
  const stream = ["rdfxml", "turtle"].includes(entry.definition.input.syntax);
  if (choice === undefined) return stream ? "stream" : "string";
  if (choice !== "auto") return choice;
  return stream ? "lazy-stream" : "eager-string";
}

/** Balanced runs resolve auto once for their single input. Ordinary campaigns resolve it per case. */
export function sourceProtocol(request, environment, entry) {
  if (environment.loadClock !== "source-through-load") return undefined;
  let jsTransport = request.sourceTransport ?? "auto";
  if (
    !measuresCampaign(request, environment) ||
    !["auto", "lazy-stream", "eager-string"].includes(jsTransport)
  )
    throw Error(
      "Source-through-load requires a paired-corpus measurement and a supported JS transport",
    );
  if (entry) jsTransport = balancedTransport(entry, jsTransport);
  return {
    ...measurementProtocol(environment),
    clock: "source-through-load",
    jsTransport,
    javaTransport: "file-stream",
  };
}

/** Source slots mirror manager slots, including the complete sampling protocol. */
function assertSourceProtocol(request, environment, entry) {
  const expected = sourceProtocol(request, environment, entry);
  if (
    (environment.loadClock !== undefined &&
      !["manager-load", "source-through-load"].includes(
        environment.loadClock,
      )) ||
    (!expected && request.sourceTransport !== undefined) ||
    !isDeepStrictEqual(environment.sourceTiming, expected) ||
    (entry &&
      expected &&
      environment.balanced?.transport !== expected.jsTransport)
  )
    throw Error("Invalid javaRdfLoad source timing or transport");
}

/** Enumerate the manager, optional source and balanced worker slots. */
export function measurementRoster(entries, environment) {
  return entries.flatMap(({ caseId }) =>
    plannedLoadWorkers(caseId, environment).groups.flatMap(({ positions }) =>
      positions.map(({ sampleId }) => ({ caseId, sampleId })),
    ),
  );
}

/** Direct guarded Job calls can bypass the controller's CPU normalization. */
function requestedCpuLimit(environment) {
  return environment.envelopeName === "javaRdfLoad"
    ? normalizeBackgroundCpuLimit(environment.backgroundCpuLimit)
    : environment.backgroundCpuLimit;
}

/** Freeze or reconstruct the requested measurement before any candidate work. */
export function earlyMeasurementPlan(request, environment) {
  const entries = comparisonCases(request, environment.catalogue);
  const jsPerformanceOnly = request.jsPerformanceOnly === true;
  const performanceProtocol = measurementProtocol(environment);
  const guarded = usesJavaRdfLoad(request, environment);
  if (guarded)
    assertSourceProtocol(
      request,
      environment,
      environment.balancedKind && request.action !== "prepare"
        ? entries[0]
        : undefined,
    );
  return {
    platform: process.platform,
    protectedJob:
      process.platform === "win32" && environment.memoryGuard !== false,
    reservedHost: environment.reservedHost === true,
    backgroundCpuLimit: requestedCpuLimit(environment),
    backgroundCpuProtocol,
    ...(guarded && environment.balanced
      ? { balancedSha256: comparisonIdentity(environment.balanced) }
      : {}),
    ...(environment.balanced?.pilot
      ? { pilotTimingEligible: environment.balanced.pilot.timingEligible }
      : {}),
    packed: Boolean(
      environment.campaignPacked || environment.candidateDirectory,
    ),
    measurementScope: environment.sourceTiming
      ? "manager-and-source-through-load"
      : "manager-load",
    roster: measurementRoster(entries, {
      performanceProtocol,
      jsPerformanceOnly,
      javaLoadSeries: jsPerformanceOnly ? null : planJavaLoadSeries(entries),
      balanced: environment.balanced,
      sourceTiming: environment.sourceTiming,
    }),
    requestedProtocol: performanceProtocol,
    sourceTiming: environment.sourceTiming ?? null,
    requestedSubject:
      environment.campaignRevision ?? currentComparisonRevision(repository),
    attemptName: basename(
      comparisonCampaignPaths(environment, repository).output ?? "",
    ),
    envelope: environment.envelope ?? null,
    requestedMemory: {
      jobMiB: environment.memoryBudgetMiB ?? null,
      nodeHeapMiB: environment.nodeHeapMiB ?? null,
      javaHeapMiB: environment.javaHeapMiB ?? null,
    },
  };
}

/** Bind the retained launch to its original requested selection. */
export async function verifyMeasurementStart(directory, expected) {
  const { plan, sha256 } = JSON.parse(
    await readFile(join(directory, "measurement-start.json"), "utf8"),
  );
  const { launchId, ...selection } = plan;
  if (
    !/^[a-f0-9-]{36}$/u.test(launchId ?? "") ||
    sha256 !== comparisonIdentity(plan) ||
    comparisonIdentity(selection) !== comparisonIdentity(expected)
  )
    throw Error(
      "The measurement selection differs from the original invocation",
    );
  return plan;
}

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

/** Resolve the same packed, single-case selection in the controller and guarded worker. */
export function balancedSelection(request, environment) {
  const { balancedPilot, pilotAttempt, balancedBlocks } = environment;
  if (environment.blockPilot !== undefined && !pilotAttempt)
    throw Error("A sealed completion requires an explicit pilot attempt");
  if (
    environment.envelopeName === "javaRdfLoad" &&
    (environment.pilotClosure !== undefined ||
      (balancedPilot !== undefined && typeof balancedPilot !== "boolean") ||
      (pilotAttempt !== undefined &&
        (typeof pilotAttempt !== "string" ||
          !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/u.test(pilotAttempt))) ||
      (balancedBlocks !== undefined &&
        (!Number.isSafeInteger(balancedBlocks) || balancedBlocks < 2)))
  )
    throw Error("Invalid javaRdfLoad balanced selection");
  const controls = [balancedPilot, pilotAttempt, balancedBlocks].filter(
    (value) => value !== undefined && value !== false,
  );
  if (!environment.balancedKind && !controls.length) return null;
  if (
    !measuresCampaign(request, environment) ||
    !(environment.campaignPacked || environment.candidateDirectory) ||
    controls.length !== 1 ||
    request.jsPerformanceOnly
  )
    throw Error(
      "Select a packed paired-corpus measurement and one balanced pilot, prior pilot or control block count",
    );
  const entries = comparisonCases(request, environment.catalogue);
  if (entries.length !== 1)
    throw Error(
      "Select one fixture, profile and parsing mode for a balanced measurement",
    );

  return entries;
}

/** Run workers bypass campaign configuration, so verify their actual schedule. */
export async function assertJavaRdfLoadJob(request, environment) {
  if (!usesJavaRdfLoad(request, environment))
    throw Error("Missing javaRdfLoad selection");
  await assertJavaRdfLoadEnvelope(environment);
  const entries = balancedSelection(request, environment);
  if (request.action === "prepare") {
    requestedCpuLimit(environment);
    measurementProtocol(environment);
    assertSourceProtocol(request, environment);
    if (
      environment.balanced ||
      environment.measurement ||
      environment.measurementHostPath
    )
      throw Error("Invalid javaRdfLoad preparation");
    if (!entries) comparisonCases(request, environment.catalogue);
    return;
  }
  if (request.action !== "run")
    throw Error("javaRdfLoad verification belongs to the controller");
  if (!request.jsPerformanceOnly)
    await assertBalancedJob(environment, entries[0]);
  if (!environment.measurement || !environment.expectedMeasurement)
    throw Error("javaRdfLoad requires a protected measurement launch");
  const { output } = comparisonCampaignPaths(environment, repository);
  if (
    !output ||
    !isAbsolute(output) ||
    environment.measurementHostPath !== join(output, "host-observations.jsonl")
  )
    throw Error("javaRdfLoad requires the selected host observation path");
  const expected = earlyMeasurementPlan(request, environment);
  const recorded = await verifyMeasurementStart(output, expected);
  if (
    comparisonIdentity(expected) !==
      comparisonIdentity(environment.expectedMeasurement) ||
    comparisonIdentity(recorded) !== comparisonIdentity(environment.measurement)
  )
    throw Error("The worker received a different measurement launch");
}

function assertPilotDecision(pilot, originalPlan) {
  if (
    !["planned", "below-resolution", "warmup-unsettled"].includes(pilot?.status)
  )
    throw Error("Missing or invalid balanced pilot decision");
  if (pilot.status !== "planned") return;
  const { processes, warmups, repetitions } = pilot;
  if (
    !Number.isSafeInteger(processes) ||
    processes < 1 ||
    processes > originalPlan.processes
  )
    throw Error("Invalid balanced pilot process count");
  if (
    !Number.isSafeInteger(warmups) ||
    warmups < 0 ||
    !Number.isSafeInteger(repetitions) ||
    repetitions < 4 ||
    warmups + repetitions > originalPlan.repetitions
  )
    throw Error("Invalid balanced pilot iteration window");
}

/** Resolve the same retained proof in the controller, launcher and guarded worker. */
export async function resolveBalancedSchedule(environment, entry, replayPilot) {
  if (environment.blockPilot !== undefined && !environment.pilotAttempt)
    throw Error("A sealed completion requires an explicit pilot attempt");
  const { caseId } = entry;
  const backgroundCpuLimit = requestedCpuLimit(environment);
  const kind = environment.balancedKind;
  const metric = environment.sourceTiming ? "sourceToLoadNanos" : "wallNanos";
  const transport = balancedTransport(
    entry,
    environment.sourceTiming?.jsTransport,
  );
  const maxBlocks = environment.maximumBlocks ?? 20;
  const delta = environment.minimumLogEffect ?? 0.03;
  const phase = environment.balancedPilot ? "pilot" : "control";
  if (!environment.pilotAttempt)
    return {
      balanced: {
        transport,
        plan: balancedLoadPlan({
          kind,
          metric,
          maxBlocks,
          delta,
          mode: phase,
          blocks: environment.balancedBlocks ?? balancedPilotDesign.blocks,
          processes: phase === "pilot" ? balancedPilotDesign.processes : 1,
          repetitions:
            phase === "pilot"
              ? balancedPilotDesign.repetitions
              : measurementProtocol(environment).repetitions,
          warmups:
            phase === "pilot" ? 0 : measurementProtocol(environment).warmups,
        }),
      },
    };
  const { output } = comparisonCampaignPaths(
    {
      ...environment,
      campaignAttempt: environment.pilotAttempt,
      outputDirectory: undefined,
    },
    repository,
  );
  const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
  const attempt = await readJson(join(output, "attempt.json"));
  const { schemaVersion, executionId, required, ...pilotInputs } = attempt;
  const originalPlan = attempt.protocols?.balanced?.plan;
  assertMeasurementEnvelope(attempt.protocols, environment.envelope ?? null);
  const original = attempt.protocols?.measurement;
  if (
    schemaVersion !== 2 ||
    comparisonIdentity(pilotInputs) !== executionId ||
    comparisonIdentity(required) !== comparisonIdentity([caseId]) ||
    originalPlan?.mode !== "pilot" ||
    original?.backgroundCpuLimit !== backgroundCpuLimit ||
    original?.backgroundCpuProtocol !== backgroundCpuProtocol ||
    attempt.candidate?.mode !== "INSTALLED_CANDIDATE" ||
    attempt.node !== process.version ||
    originalPlan.kind !== kind ||
    originalPlan.metric !== metric ||
    originalPlan.delta !== delta ||
    originalPlan.maxBlocks !== maxBlocks ||
    attempt.protocols.balanced.transport !== transport ||
    comparisonIdentity(attempt.protocols.sourceThroughLoad ?? null) !==
      comparisonIdentity(environment.sourceTiming ?? null) ||
    comparisonIdentity(attempt.protocols.envelope) !==
      comparisonIdentity(environment.envelope)
  )
    throw Error(
      "The verified pilot differs from the requested case, host assurance, background CPU policy, envelope or estimator",
    );
  const { launchId, toolchain, ...pilotSelection } = original;
  if (environment.blockPilot !== undefined && !toolchain)
    throw Error("Missing pilot toolchain");
  // Replay the pilot's own sampling design before deriving confirmation inputs.
  assertBalancedRoster(originalPlan);
  if (
    environment.envelope?.name === "javaRdfLoad" ||
    environment.blockPilot !== undefined
  ) {
    if (
      original.attemptName !== environment.pilotAttempt ||
      !isDeepStrictEqual(
        attempt.protocols.performance,
        original.requestedProtocol,
      ) ||
      !isDeepStrictEqual(
        attempt.protocols.sourceThroughLoad ?? null,
        original.sourceTiming,
      ) ||
      !isDeepStrictEqual(attempt.protocols.balanced, {
        transport,
        plan: balancedLoadPlan(originalPlan),
      })
    )
      throw Error("Invalid balanced pilot launch");
  }
  const pilotStart = await verifyMeasurementStart(output, pilotSelection);
  if (pilotStart.launchId !== launchId)
    throw Error("The verified pilot differs from its original launch");
  if (environment.blockPilot !== undefined) {
    if (
      original.reservedHost !== (environment.reservedHost === true) ||
      original.protectedJob !== true ||
      !original.packed ||
      !isDeepStrictEqual(
        original.requestedProtocol,
        measurementProtocol(environment),
      ) ||
      !isDeepStrictEqual(original.requestedMemory, {
        jobMiB: environment.memoryBudgetMiB ?? null,
        nodeHeapMiB: environment.nodeHeapMiB ?? null,
        javaHeapMiB: environment.javaHeapMiB ?? null,
      }) ||
      !isDeepStrictEqual(original.envelope, environment.envelope) ||
      original.balancedSha256 !==
        (environment.envelope.name === "javaRdfLoad"
          ? comparisonIdentity(attempt.protocols.balanced)
          : undefined)
    )
      throw Error("Changed sealed pilot selection");
    if (attempt.harnessSha256 !== (await currentHarnessIdentity()))
      throw Error("Changed sealed pilot harness");
    if (!replayPilot) throw Error("Missing sealed pilot reader");
    const { directory, receipt } = environment.blockPilot;
    const name = "block-completion.json";
    if (
      !isAbsolute(directory) ||
      receipt?.name !== name ||
      !Number.isSafeInteger(receipt.byteLength) ||
      receipt.byteLength < 1 ||
      receipt.byteLength > 16384 ||
      !jsonEquals(environment.blockPilot, {
        directory,
        receipt: {
          name,
          byteLength: receipt.byteLength,
          sha256: receipt.sha256,
        },
      })
    )
      throw Error("Invalid pilot completion pin");
    const path = join(output, name);
    const file = await lstat(path);
    if (!file.isFile() || file.nlink !== 1 || file.size !== receipt.byteLength)
      throw Error("Changed pilot completion file");
    const bytes = await readFile(path);
    if (bytes.length !== receipt.byteLength || sha256(bytes) !== receipt.sha256)
      throw Error("Changed pilot completion pin");
    const saved = JSON.parse(bytes.toString("utf8"));
    if (
      saved.schemaVersion !== 1 ||
      saved.protocol !== "comparison-load/1" ||
      saved.executionId !== executionId ||
      saved.caseId !== caseId ||
      saved.launch !== comparisonIdentity(pilotStart) ||
      saved.attemptName !== environment.pilotAttempt ||
      saved.mode !== "pilot"
    )
      throw Error("Wrong pilot completion");
    return replayPilot({ attempt, saved, output, directory });
  }
  const proof = await readJson(join(output, "independent-verification.json"));
  const retained = proof.balanced;
  if (
    proof.executionId !== executionId ||
    !proof.cases?.some(
      (row) => row.caseId === caseId && row.status === "passed",
    ) ||
    retained?.caseId !== caseId ||
    retained.mode !== "pilot" ||
    !["diagnostic", "timing-review"].includes(proof.measurement?.status)
  )
    throw Error(
      "The verified pilot differs from the requested case, host assurance, background CPU policy, envelope or estimator",
    );
  const saved =
    retained.analysis?.status === "pilot" ? retained.analysis.pilot : null;
  assertPilotDecision(saved, originalPlan);
  const report = await readJson(join(output, "report.json"));
  const measurement = proof.measurement;
  if (
    report.executionId !== executionId ||
    (environment.envelope?.name === "javaRdfLoad" &&
      (!report.cases?.some(
        (row) => row.caseId === caseId && row.status === "passed",
      ) ||
        measurement.completedWorkers !== original.roster.length ||
        !measurement.hostEvidenceSha256 ||
        report.measurementHostSha256 !== measurement.hostEvidenceSha256))
  )
    throw Error("The balanced pilot report differs from the verified attempt");
  if (attempt.harnessSha256 !== (await currentHarnessIdentity()))
    throw Error("The verified pilot differs from the requested harness");
  if (!replayPilot) throw Error("Balanced confirmation requires pilot replay");
  const pilot = await replayPilot({ attempt, proof, report, output });
  return balancedConfirmation(attempt, measurement, pilot, true);
}

/** Shared projection after independent replay, including the original
 * process and warm iteration ceiling even for older pilot designs. */
export function balancedConfirmation(
  attempt,
  measurement,
  pilot,
  controlsPassed,
) {
  const [caseId] = attempt.required;
  const { transport, plan: originalPlan } = attempt.protocols.balanced;
  const { toolchain } = attempt.protocols.measurement;
  const { kind, metric, maxBlocks, delta } = originalPlan;
  assertPilotDecision(pilot, originalPlan);
  if (pilot.status !== "planned")
    return {
      pilotClosure: { caseId, pilot, executionId: attempt.executionId },
    };
  return {
    balanced: {
      transport,
      baseline: kind === "js-js" ? attempt.candidate : null,
      pilot: {
        executionId: attempt.executionId,
        host: attempt.protocols.reportCampaign.host,
        toolchain,
        processor: measurement.processor,
        jdk: attempt.oracle.jdk,
        timingEligible:
          controlsPassed === true &&
          measurement.status === "timing-review" &&
          Boolean(attempt.protocols.reportCampaign.host?.cohort),
      },
      plan: balancedLoadPlan({
        kind,
        metric,
        maxBlocks,
        delta,
        mode: "confirmation",
        blocks: pilot.blocks,
        processes: pilot.processes,
        warmups: pilot.warmups,
        repetitions: pilot.repetitions,
      }),
    },
  };
}

async function assertBalancedJob(environment, entry) {
  const plan = environment.balanced?.plan;
  if (
    plan?.kind !== "js-js" ||
    plan.mode !==
      (environment.balancedPilot
        ? "pilot"
        : environment.pilotAttempt
          ? "confirmation"
          : "control") ||
    (plan.mode === "control" && plan.blocks !== environment.balancedBlocks) ||
    plan.metric !==
      (environment.sourceTiming ? "sourceToLoadNanos" : "wallNanos")
  )
    throw Error(
      "javaRdfLoad requires a resolved balanced JS/JS plan for the selected clock",
    );
  assertBalancedRoster(plan);
  if (
    environment.balanced.transport !==
    balancedTransport(entry, environment.sourceTiming?.jsTransport)
  )
    throw Error("Invalid balanced transport");
  // Guarded Jobs check the controller's selection against the retained proof.
  const { balanced } = await resolveBalancedSchedule(
    environment,
    entry,
    ({ proof, saved }) => {
      if (!saved) return proof.balanced.analysis.pilot;
      // The launcher checks the controller's exact selection. Both the
      // controller and the admitted Job separately reopen the entire roster.
      if (saved.selection !== comparisonIdentity(environment.balanced))
        throw Error("Changed sealed confirmation selection");
      return { balanced: environment.balanced };
    },
  );
  if (!balanced || !isDeepStrictEqual(environment.balanced, balanced))
    throw Error("Invalid balanced measurement selection or pilot identities");
}

/** Transfer only plain data so callbacks, inherited selectors and JSON hooks cannot change the approved action. */
export function snapshotCampaign(request, environment) {
  function copy(value) {
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) return Object.freeze(Array.from(value, copy));
    const prototype = Object.getPrototypeOf(value);
    if (
      (prototype && Object.getPrototypeOf(prototype)) ||
      typeof value.toJSON === "function"
    )
      throw Error("javaRdfLoad requires plain data without toJSON");
    return Object.freeze(
      Object.fromEntries(
        Object.entries(value)
          .filter(([, v]) => v !== undefined)
          .map(([key, v]) => [key, copy(v)]),
      ),
    );
  }
  const action = request.action;
  const options = {
    ...environment,
    localSeeds: [...(environment.localSeeds ?? [])],
  };
  options.backgroundCpuLimit = requestedCpuLimit(options);
  // Verification stays in the controller. Keep its callbacks outside the data snapshot.
  const callbacks = [];
  if (action === "verify")
    for (const [key, value] of Object.entries(options))
      if (typeof value === "function") {
        callbacks.push([key, value]);
        delete options[key];
      }
  const snapshot = copy({ request, environment: options });
  // Reject remaining non-JSON values (including nested callbacks) before transport.
  comparisonIdentity(snapshot);
  if (
    action !== snapshot.request.action ||
    !usesJavaRdfLoad(snapshot.request, snapshot.environment)
  )
    throw Error("javaRdfLoad selection changed");
  return {
    request: snapshot.request,
    environment: { ...snapshot.environment, ...Object.fromEntries(callbacks) },
  };
}

/** Resolve the same Job limits for launch and checkout study replay. */
export function comparisonJobMemory(environment) {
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
  return { budgetMiB, nodeHeapMiB };
}

export async function runWindowsComparisonJob(
  request,
  environment,
  worker,
  block,
) {
  const javaRdfLoad = usesJavaRdfLoad(request, environment);
  if (javaRdfLoad) {
    // Capture data before the first await. Never invoke caller serialization hooks.
    ({ request, environment } = snapshotCampaign(request, environment));
    await assertJavaRdfLoadJob(request, environment);
  }
  const { budgetMiB, nodeHeapMiB } = comparisonJobMemory(environment);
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
    block,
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

async function comparisonChild(
  request,
  environment,
  launch,
  validateWire,
  block,
) {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-comparison-job-"));
  try {
    const path = join(directory, "request.json");
    const payload =
      JSON.stringify({
        request,
        block,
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
