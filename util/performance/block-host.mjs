/** Owner-only verification, after the Job has exited and the controller
 * grant has drained. The receipt binds native evidence, never timing credit. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { arch, cpus, release, totalmem } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGE_VERSION } from "../../scripts/package-identity.mjs";
import {
  campaignToolchain,
  comparisonCampaignPaths,
} from "../owlapi-reference/comparison-campaign.mjs";
import { measurementCases } from "../owlapi-reference/comparison-cases.mjs";
import {
  measuresCampaign,
  comparisonLoadSettings,
  replayComparisonMemory,
  usesJavaRdfLoad,
} from "../owlapi-reference/comparison-envelopes.mjs";
import {
  comparisonIdentity,
  currentHarnessIdentity,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  assertJavaRdfLoadJob,
  comparisonJobMemory,
  earlyMeasurementPlan,
  verifyMeasurementStart,
} from "../owlapi-reference/comparison-job.mjs";
import {
  admitsFixedReserve,
  admitsPerformanceProcessor,
  assertMeasurementEnvelope,
  coversMemoryReserve,
  sealMeasurementHost,
} from "../owlapi-reference/comparison-measurement.mjs";
import { assertRegistryQualificationOutputDirectory } from "../owlapi-reference/comparison-subject.mjs";
import { blockHeaders, localRunHeaders } from "./records.mjs";
import { workerEnvironment } from "./worker-environment.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));

function same(actual, expected) {
  assert.equal(comparisonIdentity(actual), comparisonIdentity(expected));
}

// Match the launcher's GlobalMemoryStatusEx total and integer division.
// The admission event follows Job creation. Its counters are not the
// earlier budget-plus-reserve check performed by the native launcher.
export function checkBlockAdmission(
  events,
  envelope,
  physicalBytes = totalmem(),
) {
  const [start, admission] = events;
  assert.equal(start.kind, "start");
  assert.equal(start.intervalMs, 1000);
  assert.equal(admission.kind, "admission");
  assert.equal(admission.status, "admitted");
  assert.equal(admission.reason, null);
  assert.equal(admission.budgetMiB, envelope.windowsJobMiB);
  assert.ok(
    admitsPerformanceProcessor(admission.processor),
    "Missing performance affinity",
  );
  if (envelope.name === "javaRdfLoad") {
    assert.equal(envelope.windowsReserveMiB, 1024);
    assert.equal(admission.reserveBytes, 1024 ** 3);
  } else {
    assert.ok(Number.isSafeInteger(physicalBytes) && physicalBytes > 0);
    assert.equal(
      admission.reserveBytes,
      Math.max(
        2 * 1024 ** 3,
        Math.min(6 * 1024 ** 3, Math.floor(physicalBytes / 5)),
      ),
    );
  }
  assert.ok(
    coversMemoryReserve(admission, admission.reserveBytes),
    "Insufficient comparison reserve",
  );
  return admission;
}

export function checkBlockTelemetry(events, envelope, physicalBytes) {
  const admission = checkBlockAdmission(events, envelope, physicalBytes);
  const final = events.at(-1);
  assert.equal(final.kind, "final");
  assert.equal(final.status, "exited");
  assert.equal(final.exitCode, 0);
  assert.equal(final.reason, null);
  assert.ok(admitsFixedReserve(envelope, events));
  let previous = 0;
  for (const [index, event] of events.entries()) {
    assert.equal(event.schemaVersion, 1);
    const stamp = Date.parse(event.timestamp);
    assert.ok(typeof event.timestamp === "string" && stamp >= previous);
    previous = stamp;
    if (index > 1 && index < events.length - 1)
      assert.equal(event.kind, "periodic");
    if (index) assert.ok(coversMemoryReserve(event, admission.reserveBytes));
  }
  return admission;
}

/** Resolve the workload and subject identically at selection and launch.
 * Original options and normalized Job settings have separate checks. */
export function publicBlockSelection(request, environment) {
  assert.equal(request.action, "run");
  assert.ok(
    Array.isArray(request.measurements) &&
      request.measurements.includes("performance") &&
      request.measurements.every((name) =>
        ["structure", "behavior", "performance"].includes(name),
      ),
  );
  assert.ok(
    !request.loadOnly &&
      request.plannedCases === undefined &&
      !request.loadEngine &&
      !request.materializeAxioms &&
      !request.allocationProfile &&
      !request.shard &&
      !environment.benchmarkMode &&
      !environment.javaBaselinePath &&
      !environment.nativeObservations,
    "Expected public comparison load controls",
  );
  assert.ok(
    request.jsPerformanceOnly === undefined ||
      typeof request.jsPerformanceOnly === "boolean",
  );
  assert.ok(
    [undefined, "manager-load", "source-through-load"].includes(
      environment.loadClock,
    ),
  );
  const campaign = measuresCampaign(request, environment);
  assert.ok(
    !request.jsPerformanceOnly || request.suite === "paired-corpus",
    "JavaScript-only timing requires a paired-corpus performance measurement",
  );
  const registry = environment.registryVersion !== undefined;
  const packed = Boolean(
    environment.candidateDirectory || environment.campaignPacked,
  );
  if (environment.candidateDirectory !== undefined)
    assert.ok(
      isAbsolute(environment.candidateDirectory),
      "Expected absolute candidate directory",
    );
  assert.ok(
    campaign ||
      (!environment.campaignAttempt && !environment.campaignDirectory),
  );
  assert.ok(
    !environment.campaignPacked ||
      (campaign && !environment.candidateDirectory),
  );
  assert.ok(
    !registry || (!campaign && !packed),
    "Conflicting registry selection",
  );
  if (registry) {
    assert.equal(environment.registryVersion, PACKAGE_VERSION);
    assert.ok(
      !environment.offline,
      "Public registry selection requires original metadata access",
    );
  }
  assert.ok(
    campaign || registry || packed,
    "Expected packed, registry or signed campaign",
  );
  const mode = registry
    ? "PUBLIC_REGISTRY"
    : packed
      ? "INSTALLED_CANDIDATE"
      : "SOURCE";
  const entries = measurementCases(request, environment.catalogue);
  assert.ok(
    entries.length &&
      entries.every(
        ({ definition }) =>
          ["direct-load", "strict-first"].includes(definition.scenario) &&
          !definition.measurements &&
          !definition.oracle &&
          definition.syntaxCoverage?.pairing !== "unsupported" &&
          (!definition.originalRdfXml ||
            request.measurements.includes("structure")),
      ),
    "Expected measurable public loads",
  );
  return { entries, campaign, mode };
}

/** The packed flag alone cannot distinguish registry from checkout. */
function checkStandaloneLaunch(request, environment, mode, output) {
  assert.ok(
    [undefined, "standard", "constrainedHost"].includes(
      environment.envelope?.name,
    ),
  );
  assert.ok([undefined, "manager-load"].includes(environment.loadClock));
  assert.equal(request.sourceTransport, undefined);
  assert.ok([undefined, "off"].includes(environment.backgroundCpuLimit));
  assert.ok([undefined, false].includes(environment.campaignPacked));
  assert.ok([undefined, false].includes(environment.balancedPilot));
  for (const key of [
    "campaignDirectory",
    "campaignAttempt",
    "campaignRevision",
    "campaignLock",
    "campaignBinding",
    "balanced",
    "balancedKind",
    "balancedBlocks",
    "pilotAttempt",
    "pilotClosure",
    "sourceTiming",
    "isolatedLoad",
  ])
    assert.equal(environment[key], undefined, "Unexpected " + key);

  if (mode === "PUBLIC_REGISTRY") {
    assert.equal(environment.consumerLock, undefined);
    assertRegistryQualificationOutputDirectory(output);
  } else {
    assert.equal(mode, "INSTALLED_CANDIDATE");
    assert.equal(environment.offline, true);
    assert.ok(isAbsolute(environment.privateCache ?? ""));
  }
}

/** Check the owner selection before granting a Job and again after exit. */
export async function verifyBlockLaunch({
  request,
  settings,
  environment,
  output,
}) {
  assert.ok(isAbsolute(output));
  assert.equal(comparisonCampaignPaths(environment, repository).output, output);
  assert.equal(
    environment.measurementHostPath,
    join(output, "host-observations.jsonl"),
  );
  if (usesJavaRdfLoad(request, environment))
    await assertJavaRdfLoadJob(request, environment);

  const { entries, campaign, mode } = publicBlockSelection(
    request,
    environment,
  );
  const subject = campaign ? undefined : mode;
  if (subject) checkStandaloneLaunch(request, environment, subject, output);
  const expected = earlyMeasurementPlan(request, environment);
  assert.equal(expected.platform, "win32");
  assert.equal(expected.protectedJob, true);
  assert.ok(environment.expectedMeasurement && environment.measurement);
  same(environment.expectedMeasurement, expected);
  const original = await verifyMeasurementStart(output, expected);
  same(environment.measurement, original);

  // Original options come from the invocation, never from the expanded
  // child settings or the retained record's own requested values.
  const memory = await replayComparisonMemory(
    original.comparisonMemory,
    request,
    settings,
    entries.map(({ input }) => input.id),
  );
  assert.equal(memory.protocol, "ontology");
  const selected = comparisonLoadSettings(memory);
  same(environment.comparisonMemory, memory);
  same(original.envelope, memory.envelope);
  if (selected.envelope) same(environment.envelope, selected.envelope);
  else assert.equal(environment.envelope, undefined);
  assert.equal(environment.envelopeName, settings.envelopeName);
  assert.equal(environment.balancedKind, settings.balancedKind);
  assert.equal(environment.comparisonBudget, undefined);
  for (const key of [
    "memoryBudgetMiB",
    "nodeHeapMiB",
    "javaInitialHeapMiB",
    "javaHeapMiB",
    "javaCollector",
  ])
    assert.equal(environment[key], selected[key]);

  return { entries, selected, original, subject };
}

async function launchEvidence(block, request, settings, environment, output) {
  const { entries, selected, original, subject } = await verifyBlockLaunch({
    request,
    settings,
    environment,
    output,
  });
  assert.equal(block.dispatch.launch, comparisonIdentity(original));
  same(block.plan.comparisonMemory, selected.comparisonMemory);
  assert.equal(
    block.plan.envelope,
    selected.comparisonMemory.envelopeName ?? "comparisonJob",
  );
  const { schemaVersion, executionId, required, ...inputs } = JSON.parse(
    await readFile(join(output, "attempt.json"), "utf8"),
  );
  assert.equal(schemaVersion, 2);
  assert.equal(executionId, comparisonIdentity(inputs));
  assert.equal(inputs.node, process.version);
  assert.equal(inputs.harnessSha256, await currentHarnessIdentity());
  assert.equal(
    inputs.candidate.mode === "INSTALLED_CANDIDATE",
    original.packed,
  );
  const { protocols } = inputs;
  if (subject) {
    assert.equal(inputs.candidate.mode, subject);
    if (subject === "PUBLIC_REGISTRY")
      assert.equal(
        inputs.candidate.package.version,
        environment.registryVersion,
      );
    assert.equal(inputs.candidate.sourceCommit, undefined);
    assert.equal(protocols.reportCampaign, undefined);
    assert.equal(protocols.balanced, undefined);
    assert.equal(protocols.sourceThroughLoad, undefined);
    assert.equal(block.plan.pilot, undefined);
  }
  same(inputs.measurements, [...new Set(request.measurements)].sort());
  assert.equal(
    Boolean(protocols.jsPerformanceOnly),
    request.jsPerformanceOnly === true,
  );
  assert.equal(
    block.plan.engine === "javascript",
    request.jsPerformanceOnly === true,
  );
  assert.ok(!protocols.isolatedLoad);
  const plan = protocols.measurement;
  assertMeasurementEnvelope(protocols, selected.envelope);
  same(protocols.envelope ?? null, selected.comparisonMemory.envelope);
  same(plan, {
    ...original,
    toolchain: campaignToolchain(
      repository,
      original.requestedSubject,
      original.packed,
    ),
  });
  if (Object.hasOwn(block.measurement, "toolchain"))
    same(block.measurement, plan);
  else same(block.measurement, original);
  same(protocols.performance, original.requestedProtocol);
  same(block.plan.performanceProtocol, protocols.performance);
  same(protocols.sourceThroughLoad ?? null, original.sourceTiming);
  same(block.plan.sourceTiming ?? null, original.sourceTiming);
  same(protocols.balanced ?? null, environment.balanced ?? null);
  same(block.plan.balanced ?? null, protocols.balanced?.plan ?? null);
  assert.equal(protocols.windowsJobMemoryMiB, environment.memoryBudgetMiB);
  assert.equal(protocols.nodeHeapMiB, environment.nodeHeapMiB);
  assert.equal(protocols.javaHeapMiB, environment.javaHeapMiB);
  same(
    required,
    entries.map(({ caseId }) => caseId),
  );
  const rows = block.cases.filter((row) => !row.control);
  same(
    rows.map(({ caseId }) => caseId),
    required,
  );
  for (const [i, row] of rows.entries()) {
    assert.ok(
      ["direct-load", "strict-first"].includes(row.definition.scenario),
    );
    assert.equal(row.executionId, executionId);
    same(row.definition, entries[i].definition);
  }
  return { executionId, plan };
}

/** Require the complete native stream, including its last delimiter. An
 * interrupted prefix can be kept for diagnosis but cannot earn a receipt. */
export function checkBlockSeal(
  raw,
  host,
  executionId,
  measurement,
  physicalBytes,
) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  assert.ok(text.endsWith("\n"), "Unfinished native event");
  const observations = text
    .slice(0, -1)
    .split(/\r?\n/u)
    .map((line) => JSON.parse(line));
  const seal = sealMeasurementHost(
    executionId,
    measurement,
    observations,
    "exited",
  );
  same(host, seal);
  const admission = checkBlockTelemetry(
    observations,
    measurement.envelope ?? measurement.comparisonMemory.limits,
    physicalBytes,
  );
  return { admission, telemetry: seal.sha256 };
}

/** The owner supplies the original comparison request and options, verified
 * installations, selected run IDs and runner's private binding probe. Nothing
 * here is serialized into the grant. The controller alone can observe its
 * own QoS. Require its recorded observation across siblings, not the owner's
 * process state. commitDrainedRuns rechecks the exact prefixes before seal. */
export async function inspectBlockHost(
  input,
  { request, settings, environment, output, binding },
) {
  const block = structuredClone(input);
  const { plan, cases, dispatch, directory, installations } = block;
  assert.equal(plan.protocol, "comparison-load/1");
  const headers = blockHeaders(plan, cases, dispatch);
  const { executionId, plan: measurement } = await launchEvidence(
    block,
    request,
    settings,
    environment,
    output,
  );
  const raw = await readFile(environment.measurementHostPath);
  const host = JSON.parse(
    await readFile(join(output, "measurement-host.json"), "utf8"),
  );
  const { admission, telemetry } = checkBlockSeal(
    raw,
    host,
    executionId,
    measurement,
    totalmem(),
  );
  const { budgetMiB, nodeHeapMiB } = comparisonJobMemory(environment);
  const { qos, resolvedModule } = dispatch.environment;
  assert.match(qos, /^power-throttling-control\/state=\d+\/\d+$/u);
  assert.ok(resolvedModule);
  for (const slot of installations.slice(0, 2))
    assert.equal(await binding(slot, workerEnvironment()), resolvedModule);
  assert.ok(installations.length >= 2);
  same(dispatch.environment, {
    platform: process.platform,
    release: release(),
    arch: arch(),
    cpu: cpus()[0].model,
    runtime: process.version,
    heapMiB: nodeHeapMiB,
    jobMiB: budgetMiB,
    affinity: admission.processor.appliedMask,
    power: admission.powerPlan ?? "unavailable",
    qos,
    resolvedModule,
    clock: "source-through-load",
    sampler: "peak-working-set",
    compileCache: false,
  });
  const pending = new Map(headers.map(({ run }) => [run.run, run]));
  for (const header of localRunHeaders(directory)) {
    const id = header.run.run;
    if (!dispatch.roster.includes(id)) continue;
    assert.equal(header.kind, "partial.jsonl");
    same(header.run, pending.get(id));
    same(header.plan, plan);
    pending.delete(id);
  }
  assert.equal(pending.size, 0, "Missing comparison participant");
  return { launch: dispatch.launch, telemetry, reserve: "passed" };
}
