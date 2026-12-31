/** Reconstruct one public-load selection from the invocation and retained
 * originals. The same admission runs in the Job and at owner-side drain. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { jsonEquals } from "../../scripts/canonical-json.mjs";
import { PACKAGE_VERSION } from "../../scripts/package-identity.mjs";
import {
  campaignToolchain,
  comparisonCampaignPaths,
} from "../owlapi-reference/comparison-campaign.mjs";
import { comparisonCases } from "../owlapi-reference/comparison-cases.mjs";
import {
  comparisonIdentity,
  currentHarnessIdentity,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  measuresCampaign,
  selectComparisonEnvelope,
  usesJavaRdfLoad,
} from "../owlapi-reference/comparison-envelopes.mjs";
import {
  balancedSelection,
  earlyMeasurementPlan,
  resolveBalancedSchedule,
  snapshotCampaign,
  sourceProtocol,
  verifyMeasurementStart,
} from "../owlapi-reference/comparison-job.mjs";
import {
  assertMeasurementEnvelope,
  normalizeBackgroundCpuLimit,
} from "../owlapi-reference/comparison-measurement.mjs";
import { verifyCompiledOracle } from "../owlapi-reference/comparison-oracle.mjs";
import { verifyBlockLaunch } from "./block-host.mjs";
import { planJavaLoadSeries } from "./block-observation.mjs";
import { admitBlockPacked } from "./block-packed.mjs";
import { admitBlockSources } from "./block-subjects.mjs";
import { matchesControls } from "./pairing.mjs";
import {
  benchmarkPolicy,
  checkHarness,
  releasedJavaIdentity,
  selectLoads,
} from "./plan.mjs";
import { planDigest } from "./records.mjs";
import { verifyInputs } from "./verify-inputs.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const json = async (path) => JSON.parse(await readFile(path, "utf8"));

/** Use the original (pre-campaignEnvironment) request and options. Never
 * accept a precomputed roster, resolved pilot, envelope or transport. */
export async function selectBlock(request, environment, replayBalancedPilot) {
  if (usesJavaRdfLoad(request, environment))
    ({ request, environment } = snapshotCampaign(request, environment));
  else ({ request, environment } = structuredClone({ request, environment }));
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
  assert.ok(
    campaign ||
      (environment.backgroundCpuLimit === undefined &&
        !environment.campaignRevision &&
        !environment.campaignLock),
    "Expected a paired-corpus campaign",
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
  for (const key of [
    "balanced",
    "pilotClosure",
    "sourceTiming",
    "expectedMeasurement",
    "measurement",
    "envelope",
    "isolatedLoad",
    "campaignBinding",
    "measurementHostPath",
    "javaLoadSeries",
    "packageDirectory",
    "consumerDirectory",
    "registryMetadata",
    "jsPerformanceOnly",
    "comparisonBudget",
  ])
    assert.equal(environment[key], undefined, "Unexpected " + key);
  const entries = comparisonCases(request, environment.catalogue);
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
  if (request.scenario === "strict-first") environment.timeoutMs ??= 240_000;
  assert.ok(!environment.javaCollector || environment.javaCollector === "G1");
  environment.backgroundCpuLimit = normalizeBackgroundCpuLimit(
    environment.backgroundCpuLimit,
  );
  environment = await selectComparisonEnvelope(
    environment,
    entries.map(({ input }) => input.id),
  );
  assert.ok(
    ["standard", "constrainedHost", "javaRdfLoad"].includes(
      environment.envelope.name,
    ),
  );
  if (environment.envelope.name !== "standard")
    assert.equal(environment.envelopeName, environment.envelope.name);
  const balanced = balancedSelection(request, environment);
  const sourceTiming = sourceProtocol(request, environment, balanced?.[0]);
  if (!sourceTiming) assert.equal(request.sourceTransport, undefined);
  else environment.sourceTiming = sourceTiming;
  if (balanced) {
    const resolved = await resolveBalancedSchedule(
      environment,
      entries[0],
      (proof) => replayBalancedPilot(structuredClone(entries), proof),
    );
    if (resolved.pilotClosure) return resolved;
    environment.balanced = resolved.balanced;
  }
  const expectedMeasurement = earlyMeasurementPlan(request, environment);
  const policy = await benchmarkPolicy();
  const { selected, catalogue } = await selectLoads(
    policy.controls,
    policy.rules,
  );
  assert.ok(
    matchesControls(
      selected.map(({ row }) => row),
      policy.controls,
    ),
  );
  return {
    request,
    environment,
    expectedMeasurement,
    entries,
    policy,
    selected,
    catalogue,
    mode,
    campaign,
  };
}

function same(actual, expected, message) {
  if (actual === undefined || expected === undefined)
    assert.equal(actual, expected, message);
  else assert.ok(jsonEquals(actual, expected), message);
}

function checkDocument(actual, expected) {
  const { path, ...pin } = actual;
  assert.ok(path);
  same(pin, expected, "Changed comparison document");
}

/** Pass only the private receipt pins to replay. An interrupted worker
 * can leave evidence but cannot supply a semantic observation. */
export async function bindTimedCase(
  entry,
  output,
  attempt,
  environment,
  owners,
  prior,
) {
  const { caseId } = entry;
  const directory = join(output, caseId);
  const observation =
    prior === undefined
      ? await owners.prepareTimedCase(
          entry,
          environment,
          directory,
          owners.java,
          attempt,
        )
      : await owners.replayTimedCase(
          entry,
          directory,
          attempt,
          structuredClone(prior),
          environment,
        );
  assert.notEqual(
    observation.status,
    "interrupted",
    "Interrupted comparison case",
  );
  const { pins, semanticSha256, admissionSha256, jsRequest, nativeRequest } =
    observation;
  assert.equal(observation.caseId, caseId);
  assert.equal(observation.executionId, attempt.executionId);
  assert.equal(admissionSha256, comparisonIdentity(attempt));
  assert.equal(pins.js?.name, "js-load.json");
  assert.equal(pins.native?.name, "native-result.json");
  if (prior !== undefined) same(pins, prior);
  assert.equal(
    pins.requestsSha256,
    comparisonIdentity({ jsRequest, nativeRequest }),
  );
  assert.match(semanticSha256, /^[a-f0-9]{64}$/u);
  return observation;
}

function managerTransport({ sourceTiming, balanced }) {
  const choice = sourceTiming?.jsTransport;
  if (choice && choice !== "auto")
    return choice === "lazy-stream" ? "stream" : "string";
  return balanced?.transport ?? "auto";
}

/** The launch owner retains the original invocation, normalized acquisition
 * facts, verified start, sibling descriptors, controls and dispatch. Both
 * passes reopen the slots. Only preparation observes untimed semantics.
 * Drain supplies the original pins in case order, never a controller verdict.
 * Neither pass acquires a subject or starts a Job. */
export async function admitBlock(input, owners, priorPins) {
  const {
    request: invocation,
    environment: settings,
    method,
    seed,
    controls,
    installations: slots,
    scratch,
    acquisition,
    dispatch,
    directory,
    start,
    attempt,
  } = structuredClone(input);
  const prior = structuredClone(priorPins);
  assert.ok(Array.isArray(slots) && slots.length >= 2);
  assert.ok(!Object.hasOwn(dispatch, "environment"));
  assert.equal(dispatch.launch, comparisonIdentity(start));
  assert.match(seed, /^[0-9a-f]{8}$/u);
  await checkHarness(method);
  const selection = await selectBlock(
    invocation,
    settings,
    owners.replayBalancedPilot,
  );
  assert.ok(!selection.pilotClosure, "Pilot closed without confirmation");
  const {
    request,
    environment: selectedEnvironment,
    expectedMeasurement,
    entries,
    policy,
    selected,
    campaign,
    mode,
  } = selection;
  assert.equal(expectedMeasurement.protectedJob, true);
  const { output, workspace } = comparisonCampaignPaths(
    selectedEnvironment,
    repository,
  );
  assert.ok(isAbsolute(output));
  async function checkLaunch() {
    const original = campaign
      ? (
          await verifyBlockLaunch({
            request,
            output,
            environment: {
              ...selectedEnvironment,
              measurement: start,
              expectedMeasurement,
              measurementHostPath: join(output, "host-observations.jsonl"),
            },
          })
        ).original
      : await verifyMeasurementStart(output, expectedMeasurement);
    same(start, original);
    same(attempt, await json(join(output, "attempt.json")));
  }
  await checkLaunch();
  const environment = {
    ...selectedEnvironment,
    // Both the guarded snapshot and the Job wire encode this Map as pairs.
    localSeeds: new Map(selectedEnvironment.localSeeds ?? []),
    outputDirectory: output,
    performanceProtocol: start.requestedProtocol,
    jsPerformanceOnly: request.jsPerformanceOnly === true,
  };
  delete environment.campaignAttempt;
  assert.equal(attempt.candidate.mode, mode);
  if (prior !== undefined) {
    assert.ok(Array.isArray(prior));
    assert.equal(prior.length, entries.length);
    for (const pin of prior) assert.ok(pin && pin.requestsSha256);
  }
  const { schemaVersion, executionId, required, ...inputs } = attempt;
  assert.equal(schemaVersion, 2);
  assert.equal(comparisonIdentity(inputs), executionId);
  same(
    required,
    entries.map(({ caseId }) => caseId),
  );
  assert.equal(inputs.node, process.version);
  assert.equal(inputs.harnessSha256, await currentHarnessIdentity());
  same(inputs.measurements, [...new Set(request.measurements)].sort());
  const { candidate, oracle, protocols } = inputs;
  const { balanced, sourceTiming, envelope } = environment;
  const mixed = request.jsPerformanceOnly !== true;
  const series = mixed ? planJavaLoadSeries(entries) : new Map();
  const measurement = {
    ...start,
    toolchain: campaignToolchain(
      repository,
      start.requestedSubject,
      start.packed,
    ),
  };
  same(protocols.measurement, measurement);
  assertMeasurementEnvelope(protocols, envelope);
  same(protocols.envelope, envelope);
  same(protocols.performance, start.requestedProtocol);
  same(protocols.balanced, balanced);
  same(protocols.sourceThroughLoad, sourceTiming);
  assert.equal(protocols.jsPerformanceOnly, mixed ? undefined : true);
  assert.equal(
    protocols.javaLoadSeries,
    series.size ? "per-native-input" : undefined,
  );
  assert.equal(protocols.worker, 4);
  assert.equal(protocols.comparison, 1);
  assert.equal(protocols.case, sourceTiming ? 2 : 1);
  same(protocols.managerClocks, {
    js: "process.hrtime.bigint",
    java: "System.nanoTime",
  });
  assert.equal(protocols.windowsJobMemoryMiB, environment.memoryBudgetMiB);
  assert.equal(protocols.nodeHeapMiB, environment.nodeHeapMiB);
  assert.equal(protocols.javaHeapMiB, environment.javaHeapMiB);
  assert.equal(protocols.isolatedLoad, undefined);
  if (campaign) {
    environment.campaignDirectory = workspace;
    environment.campaignRevision = start.requestedSubject;
    environment.cacheDirectory ??= join(workspace, "cache");
    environment.javaBuildCacheDirectory ??= join(workspace, "java-helpers");
    if (environment.campaignPacked) {
      assert.equal(
        acquisition.candidateDirectory,
        join(workspace, "packed", start.requestedSubject),
      );
      environment.candidateDirectory = acquisition.candidateDirectory;
    }
    same(protocols.reportCampaign, acquisition.campaignBinding);
    assert.equal(candidate.sourceCommit, start.requestedSubject);
    assert.equal(protocols.reportCampaign.sourceCommit, candidate.sourceCommit);
    assert.equal(protocols.reportCampaign.harnessCommit, method.code);
  } else {
    assert.equal(candidate.sourceCommit, undefined);
    assert.equal(protocols.reportCampaign, undefined);
  }
  if (mode === "PUBLIC_REGISTRY")
    environment.registryMetadata = acquisition.registryMetadata;

  // The legacy JS-only timing path still uses native semantic evidence.
  // Never invent a measured Java participant for that untimed observation.
  const { harnessDigests, jdk, ...identity } = oracle;
  assert.ok(Array.isArray(harnessDigests) && harnessDigests.length);
  const { manifestSha256 } = acquisition;
  assert.match(manifestSha256, /^[a-f0-9]{64}$/u);
  if (prior === undefined)
    assert.equal(owners.java.helperBuild.manifestSha256, manifestSha256);
  const checkJava = async (options) => {
    same(
      await verifyCompiledOracle(output, options, true),
      { identity: oracle, manifestSha256 },
      "Changed comparison Java binding",
    );
  };
  await checkJava(environment);
  if (balanced?.pilot)
    await owners.checkPilotHost(
      {
        ...environment,
        outputDirectory: output,
        campaignBinding: protocols.reportCampaign,
      },
      measurement.toolchain,
      await owners.nativeHostObservations(output),
    );
  const admitted =
    mode === "SOURCE"
      ? await admitBlockSources(start, candidate, scratch, slots)
      : await admitBlockPacked(
          start,
          candidate,
          environment,
          scratch,
          owners.captureInstalledIdentity,
          slots,
        );
  const { installations } = admitted;
  same(installations, slots, "Changed comparison installation");
  assert.equal(installations.length, balanced?.plan.kind === "js-js" ? 3 : 2);
  const { packageDirectory, consumerDirectory } = installations[1];
  Object.assign(environment, { packageDirectory, consumerDirectory });
  const packages = [installations[1].identity];
  if (mixed) packages.push(releasedJavaIdentity(environment, identity, jdk));
  if (installations[2]) packages.push(installations[2].identity);
  const transport = managerTransport(environment);
  const plan = {
    t: "plan",
    schema: 3,
    mode: "scheduled",
    protocol: "comparison-load/1",
    engine: mixed ? "mixed" : "javascript",
    shares: 1,
    packages,
    code: method.code,
    harness: method.harness,
    ...policy,
    seed,
    rounds: policy.rules.rounds,
    envelope: envelope.name,
    performanceProtocol: start.requestedProtocol,
    transport,
    ...(sourceTiming && { sourceTiming }),
    ...(balanced && { balanced: balanced.plan }),
    ...(balanced?.pilot && { pilot: balanced.pilot.executionId }),
  };
  const cases = [];
  const observations = [];
  assert.equal(controls.length, selected.length);
  for (const [index, { request: expected }] of selected.entries()) {
    const { document, imports, ...options } = controls[index];
    checkDocument(document, expected.document);
    assert.equal(imports.length, expected.imports.length);
    imports.forEach((pin, i) => checkDocument(pin, expected.imports[i]));
    same(
      { ...options, document: expected.document, imports: expected.imports },
      expected,
    );
  }
  await verifyInputs(controls);
  for (const [index, entry] of entries.entries()) {
    const { caseId, definition } = entry;
    const observation = await bindTimedCase(
      entry,
      output,
      attempt,
      environment,
      owners,
      prior?.[index],
    );
    observations.push(observation);
    const {
      semanticSha256: semantic,
      admissionSha256,
      pins,
      jsRequest,
    } = observation;
    assert.equal(jsRequest.sourceTransport ?? "auto", transport);
    const admission = comparisonIdentity({
      admissionSha256,
      requestsSha256: pins.requestsSha256,
      semantic,
      launch: dispatch.launch,
      packages,
      caseId,
      manifestSha256,
    });
    cases.push({
      t: "case",
      n: index + 1,
      caseId,
      definition,
      executionId,
      semantic,
      admission,
      ...(mixed && { javaOwner: series.get(caseId)?.caseId ?? caseId }),
    });
  }
  for (const { row } of selected)
    cases.push({ ...row, n: cases.length + 1, control: true });
  planDigest(plan, cases);
  await checkHarness(method);
  const frozen = structuredClone(environment);
  const pins = structuredClone(observations.map(({ pins }) => pins));
  async function verify() {
    await checkLaunch();
    await admitted.verify();
    await checkJava(frozen);
    await verifyInputs(controls);
    for (const [i, entry] of entries.entries()) {
      const current = await bindTimedCase(
        entry,
        output,
        attempt,
        frozen,
        owners,
        pins[i],
      );
      assert.equal(current.semanticSha256, observations[i].semanticSha256);
    }
  }
  return {
    block: {
      plan,
      cases,
      measurement,
      controls,
      installations,
      dispatch,
      directory,
    },
    environment,
    observations,
    pins: structuredClone(pins),
    verify,
  };
}
