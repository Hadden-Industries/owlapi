/** Measure installed subjects. The command owns the host lock, recovery
 * and private scratch throughout this call, including any interrupted run. */
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { parserProgress } from "./parser-worker.mjs";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isStrictDescendantPath } from "../../scripts/release-file-utils.mjs";
import {
  ControllerDrainError,
  dispatchComparisonController,
  withComparisonController,
} from "../../scripts/comparison-host-lock.mjs";
import { canonicalJson, jsonEquals } from "../../scripts/canonical-json.mjs";
import { inspectBlockHost, verifyBlockLaunch } from "./block-host.mjs";
import { planJavaLoadSeries } from "./block-observation.mjs";
import { verifyInputs } from "./verify-inputs.mjs";
import { inputDigest, loadingInputs } from "./input-identity.mjs";
import {
  selectComparisonEnvelope,
  selectPreserveLoadEnvelope,
  usesJavaRdfLoad,
} from "../owlapi-reference/comparison-envelopes.mjs";
import {
  comparisonNodeHeapFlag,
  runWindowsComparisonJob,
  snapshotCampaign,
} from "../owlapi-reference/comparison-job.mjs";
import { needsStreamJvm } from "../owlapi-reference/comparison-java-observation.mjs";
import { measureComparisonWorker } from "../owlapi-reference/comparison-performance.mjs";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { verifiedRuntimeFiles, writeRuntimeIndex } from "./runtime-index.mjs";
import { resolutionMonitor } from "./runtime-resolution.mjs";
import {
  measurementHost,
  preserveLoadWorkerFlags,
} from "./measurement-host.mjs";
import {
  blockDispatch,
  blockHeaders,
  blockWorker,
  commitDrainedRuns,
  campaignRunBytes,
  validatePreserveWorker,
  preserveWorkerLimit,
  verifyPreparedRun,
  commitPreparedRun,
  createRun,
  newRunId,
  planDigest,
  nativeDispatch,
  nativeOutcome,
  nativeWorker,
  workerJvmLimits,
  preserveDispatch,
  preserveTrialCases,
  programWorkerIdentity,
  validateAppend,
  runLimit,
} from "./records.mjs";
import {
  profileProtocol,
  correctionLoads,
  isCurrentLoad,
  matchesControls,
  methodForRun,
  observeWorkerGroups,
  pairedRounds,
  plannedLoadWorkers,
  timingMethodIssue,
  validCampaignControls,
} from "./pairing.mjs";
import { observeLoadWorkers } from "../owlapi-reference/comparison-measurement.mjs";
import { checkHarness } from "./plan.mjs";
import { appendFailureFrame, retryFailedAppend } from "./append-recovery.mjs";
import { workerEnvironment } from "./worker-environment.mjs";
import { consumerEntryArgs } from "./consumer-entry.mjs";
import {
  measurementProgress,
  precheckFailure,
  precheckOutcome,
  workerFailure,
  workerReading,
} from "./worker-readings.mjs";

const controller = fileURLToPath(
  new URL("./campaign-cli.mjs", import.meta.url),
);
const worker = fileURLToPath(new URL("./worker.mjs", import.meta.url));

/** Node selects conditional exports at startup. Probe once with the same
 * environment as every launch, outside all worker observation windows. */
async function binding({ consumerDirectory, packageDirectory }, env, ...entry) {
  const probe = fileURLToPath(new URL("./binding-probe.mjs", import.meta.url));
  const path = JSON.parse(
    execFileSync(process.execPath, consumerEntryArgs(probe, ...entry), {
      env,
      cwd: consumerDirectory,
      windowsHide: true,
      encoding: "utf8",
    }),
  );
  if (path === null) return null;
  const file = await realpath(path);
  const root = await realpath(packageDirectory);
  if (!isStrictDescendantPath(root, file))
    throw Error("Unexpected installed module");
  return relative(root, file).split(sep).join("/");
}

const preserve = (plan) => plan.protocol === "preserve-load/1";

function presetRequest(plan, position) {
  return {
    protocol: plan.protocol,
    source: plan.packages[position - 1].source,
  };
}

// The digest in the schedule is a commitment, never authorization by itself.
// Reopen the private trial evidence at each boundary, including in the Job.
async function verifyPreserveAdmission(
  request,
  replay,
  prepared = false,
  host,
) {
  const { plan, cases, directory, requests, campaign, slots } = request;
  const { bindPreserveTrials } = await import("./campaign-plan.mjs");
  const draft = structuredClone(plan);
  delete draft.treatment.admission;
  const bound = await bindPreserveTrials(
    { draft, cases, requests, campaign, slots },
    directory,
    { prepared, replay, host },
  );
  if (plan.confirmation) {
    for (const key of ["follows", "share", "attempt", "assignment"])
      assert.deepEqual(request[key], bound[key]);
  }
  assert.equal(
    bound.digest,
    planDigest(plan, cases),
    "Unverified preserve trials",
  );
  await verifyInputs(requests);
}

function preserveTrialPosition({ plan, run, slots, cases, requests }) {
  if (!preserve(plan) || plan.mode !== "trial") return 0;

  assert.ok(!slots && !Object.hasOwn(plan.treatment, "admission"));
  const position = plan.trialRuns.indexOf(run) + 1;
  assert.ok(position === 1 || position === 2, "Unexpected trial run");
  assert.equal(requests.length, cases.length);
  checkRequests(cases, requests, plan);
  return position;
}

async function verifyTrialStart(request, position, replay, host) {
  const { plan, cases, requests, directory, campaign } = request;
  if (plan.confirmation) {
    const { authorizeConfirmation } =
      await import("./preserve-confirmation.mjs");
    await authorizeConfirmation(
      { draft: { ...plan, mode: "scheduled" }, cases, requests, campaign },
      directory,
      { completed: position - 1, replay, host },
    );
  }
  await verifyInputs(requests);
}

/** Caller owns the existing host lock and two independent installations.
 * Capture once, in frozen order. A failed trial must never be replaced. */
export async function capturePreserveTrials({
  replay,
  campaign,
  draft,
  cases,
  requests,
  subjects,
  directory,
  scratch,
  lockPath,
  prompt,
}) {
  requireMeasurementHost();
  assert.ok(preserve(draft) && draft.mode === "scheduled");
  assert.ok(!Object.hasOwn(draft.treatment, "admission"));
  const frozen = structuredClone({ draft, cases, requests, campaign });
  const plan = { ...frozen.draft, mode: "trial" };
  planDigest(plan, frozen.cases);
  assert.equal(subjects.length, 2);
  assert.equal(plan.trialRuns.length, 2);
  assert.equal(new Set(plan.trialRuns).size, 2);
  const installations = subjects.map((subject, i) => {
    assert.deepEqual(subject.identity, plan.packages[i]);
    const { consumerDirectory, packageDirectory, runtimeEdges, controlDigest } =
      subject;
    return structuredClone({
      consumerDirectory,
      packageDirectory,
      runtimeEdges,
      controlDigest,
    });
  });
  await checkRoots(installations);
  for (const [i, run] of plan.trialRuns.entries()) {
    const request = {
      ...installations[i],
      ...(plan.confirmation && { campaign }),
      plan,
      cases: frozen.cases,
      requests: frozen.requests,
      run,
      directory,
      scratch: join(scratch, run),
      presets: [await selectPreserveLoadEnvelope(presetRequest(plan, i + 1))],
    };
    await mkdir(request.scratch);
    await dispatchJob(request, subjects[i], lockPath, prompt, replay);
  }
  const { bindPreserveTrials } = await import("./campaign-plan.mjs");
  return bindPreserveTrials(frozen, directory, { replay });
}

function isNativeTrial(plan) {
  return plan.protocol === "ontology-load/1" && plan.engine === "java";
}

function isProgramTrial({ protocol }) {
  return ["parser-program/1", "api-batch/1", profileProtocol].includes(
    protocol,
  );
}

// Only the reader can interpret a retired load schedule.
function checkDispatchMode(plan, slots) {
  if (isProgramTrial(plan) || isNativeTrial(plan)) {
    assert.ok(!slots, "Program trials must be standalone");
  } else if (
    !preserve(plan) &&
    !isCurrentLoad(plan, slots ? "scheduled" : "standalone")
  )
    throw Error("Expected a current ontology load matching the dispatch mode");
}

// Check the full selection before admission and again across the Windows Job handoff.
function checkRequests(cases, requests, plan) {
  if (plan.protocol === profileProtocol) {
    assert.equal(cases.length, 1);
    assert.equal(requests.length, 1);
    assert.deepEqual(Object.keys(requests[0]).sort(), ["input", "options"]);
    const { load } = cases[0].definition;
    assert.equal(inputDigest(requests[0].input), load.input);
    return;
  }
  if (isNativeTrial(plan)) {
    assert.equal(requests.length, cases.length);
    for (const [index, item] of requests.entries()) {
      assert.deepEqual(
        Object.keys(item).sort(),
        index ? ["definition"] : ["definition", "values"],
      );
      assert.equal(inputDigest(item.definition), cases[index].input);
    }
    return;
  }
  if (plan.protocol === "api-batch/1") {
    assert.equal(cases.length, 1);
    assert.equal(requests.length, 1);
    // Full reconstruction, including the private coordinate, is asynchronous
    // and runs on both sides of the handoff before opening any records.
    assert.deepEqual(Object.keys(requests[0]).sort(), [
      ...(plan.engine === "javascript" ? ["binding"] : []),
      ...(plan.comparisonMemory ? ["memoryOptions"] : []),
      "scratch",
      "values",
    ]);
    return;
  }
  if (plan.protocol === "parser-program/1") {
    assert.equal(cases.length, 1);
    const { input, flags = [] } = cases[0].definition;
    assert.deepEqual(requests, [{ program: input, flags }]);
    return;
  }
  for (const [
    i,
    { input, profile, parsingMode, sourceTransport, loaderOptions },
  ] of cases.entries())
    assert.deepEqual(
      loadingInputs(requests[i]),
      {
        input,
        profile,
        parsingMode,
        sourceTransport,
        loaderOptions: { ...loaderOptions },
      },
      "Request differs from frozen case",
    );
}

/** Check after selection and before installation, and again for direct callers. */
export function requireMeasurementHost() {
  if (process.platform === "linux")
    throw Error(
      "Linux measurement requires external supervision and confirmed worker exit",
    );
  if (process.platform !== "win32") throw Error("Unsupported measurement host");
}

export async function measurePreparedProfile(options, method, execution) {
  const { planProfile } = await import("./profile-owner.mjs");
  const trial = await planProfile(options, execution.scratch, method);
  return measureRun({ ...execution, ...trial });
}

/** Run under one Job admission on Windows.
 * Errors after opening a run leave its partial for the next recovery pass. */
export async function measureRun({
  batchReceipt = false,
  lockPath,
  plan,
  cases,
  requests,
  subject,
  directory,
  scratch,
  prompt,
}) {
  planDigest(plan, cases);
  checkDispatchMode(plan);
  if (
    plan.packages.length !== 1 ||
    plan.shares !== 1 ||
    requests.length !== cases.length
  )
    throw Error("Expected one package and one request per case");
  assert.deepEqual(
    subject.identity,
    plan.packages[0],
    "Unexpected installed package",
  );
  checkRequests(cases, requests, plan);
  requireMeasurementHost();
  const { consumerDirectory, packageDirectory } = subject;
  const request = structuredClone({
    plan,
    cases,
    requests,
    directory,
    scratch,
    consumerDirectory,
    packageDirectory,
    runtimeEdges: subject.runtimeEdges,
    controlDigest: subject.controlDigest,
    run: newRunId(),
  });
  if (batchReceipt) assert.equal(plan.protocol, "api-batch/1");
  return dispatchJob(
    request,
    subject,
    lockPath,
    prompt,
    undefined,
    batchReceipt,
  );
}

/** One Job per share under the caller's lock. Return paths in subject order:
 * independent control copy first, then packages 1 through N. */
export async function measureShare({
  replay,
  plan,
  cases,
  requests,
  subjects,
  directory,
  scratch,
  lockPath,
  campaign,
  follows = null,
  share,
  attempt,
  assignment,
  prompt,
  pilot = false,
  checkpoint,
}) {
  requireMeasurementHost();
  assert.equal(typeof pilot, "boolean");
  if (pilot) assert.ok(isCurrentLoad(plan, "scheduled"));
  planDigest(plan, cases);
  if (
    (!isCurrentLoad(plan, "scheduled") && !preserve(plan)) ||
    subjects.length !== plan.packages.length + 1 ||
    requests.length !== cases.length
  )
    throw Error("Invalid campaign roster");
  const slots = subjects.map(
    (
      {
        identity,
        consumerDirectory,
        packageDirectory,
        runtimeEdges,
        controlDigest,
      },
      position,
    ) => {
      assert.deepEqual(
        identity,
        plan.packages[(position || 1) - 1],
        "Unexpected installed package",
      );
      return {
        consumerDirectory,
        packageDirectory,
        runtimeEdges,
        controlDigest,
        run: newRunId(),
      };
    },
  );
  const request = structuredClone({
    plan,
    cases,
    requests,
    directory,
    scratch,
    campaign,
    follows,
    share,
    attempt,
    assignment,
    slots,
    ...(pilot && { pilot }),
  });
  if (preserve(plan)) {
    request.presets = await Promise.all(
      request.plan.packages.map((_, i) =>
        selectPreserveLoadEnvelope(presetRequest(request.plan, i + 1)),
      ),
    );
  }
  return dispatchJob(
    request,
    subjects,
    lockPath,
    prompt,
    replay,
    false,
    checkpoint,
  );
}

// Enforce the control contract on both sides of the controller handoff.
function checkCampaignInputs({ cases, requests, share, assignment, plan }) {
  checkRequests(cases, requests, plan);
  const selected = new Set(assignment);
  const controls = cases.filter(
    (row) => row.control && row.share === share && selected.has(row.n),
  );
  if (preserve(plan)) {
    assert.equal(share, 1);
    assert.equal(requests.length, cases.length);
    assert.ok(matchesControls(controls, plan.controls));
    assert.deepEqual(
      assignment,
      cases
        .filter(
          (row) =>
            row.control ||
            !plan.confirmation ||
            row.n === plan.confirmation.case,
        )
        .map((row) => row.n),
    );
    return;
  }
  if (!validCampaignControls(plan, controls))
    throw Error("Invalid campaign controls");
}

// Resolve the actual installation roots so aliases cannot supply both arms.
async function checkParticipants(request) {
  const { plan, slots } = request;
  checkCampaignInputs(request);
  if (
    (!isCurrentLoad(plan, "scheduled") && !preserve(plan)) ||
    slots.length !== plan.packages.length + 1 ||
    new Set(slots.map((slot) => slot.run)).size !== slots.length
  )
    throw Error("Invalid campaign slots");
  const issue = timingMethodIssue(plan);
  if (issue) throw Error(issue);
  await checkRoots(slots);
}

async function checkRoots(slots) {
  const roots = new Set();
  for (const { consumerDirectory, packageDirectory } of slots) {
    const physical = await realpath(consumerDirectory);
    assert.equal(
      physical,
      consumerDirectory,
      "Expected physical consumer directory",
    );
    assert.equal(
      await realpath(packageDirectory),
      join(physical, "node_modules", "owlapi"),
      "Unexpected package root",
    );
    assert.equal(
      packageDirectory,
      join(physical, "node_modules", "owlapi"),
      "Unexpected package path",
    );
    const root = dirname(physical);
    if (
      physical !== join(root, "consumer") ||
      physical.length !== slots[0].consumerDirectory.length ||
      dirname(root) !== dirname(dirname(slots[0].consumerDirectory))
    )
      throw Error("Expected equal-length sibling installations");
    roots.add(root.toLowerCase());
  }
  if (roots.size !== slots.length)
    throw Error("Expected independent installations");
}

// The same launcher, lock grant, drain and append recovery cover the
// independent correctness witness and the full rotating cold roster.
export function dispatchBatchStage({ request, lockPath, prompt }) {
  requireMeasurementHost();
  assert.ok(["witness", "memory"].includes(request.batchStage));
  return dispatchJob(structuredClone(request), null, lockPath, prompt);
}

async function installedBatchStage(request, host) {
  const { admitBatchSources, validateBatchWitness } =
    await import("./batch-plan.mjs");
  const context = await admitBatchSources(request);
  assert.ok(context.reference);
  const recheck = async () => {
    await admitBatchSources(request);
  };
  if (request.batchStage === "witness") {
    const witness = await validateBatchWitness(context, "run");
    await recheck();
    const verified = await validateBatchWitness(context, "verify");
    assert.equal(comparisonIdentity(verified), comparisonIdentity(witness));
    return comparisonIdentity(verified);
  }
  assert.equal(request.batchStage, "memory");
  const { runBatchMemory } = await import("./batch-memory.mjs");
  return runBatchMemory(
    {
      ...context,
      directory: request.directory,
      participants: request.participants,
    },
    { host, recheck, appendObservedWorker, observeWindow },
  );
}

async function controllerSettings(request) {
  const { plan } = request;
  if (request.batchStage || plan.protocol === "api-batch/1") {
    const { batchJobSettings } = await import("./batch-plan.mjs");
    return batchJobSettings(request);
  }
  if (
    plan.protocol === "parser-program/1" &&
    plan.envelope === "comparisonJob"
  ) {
    const { parserJobSettings } = await import("./parser-plan.mjs");
    return parserJobSettings(plan);
  }
  return selectComparisonEnvelope({ envelopeName: plan.envelope }, []);
}

async function dispatchJob(
  request,
  subject,
  lockPath,
  prompt,
  replay,
  batchReceipt = false,
  checkpoint,
) {
  const { directory, scratch } = request;
  const runs =
    request.batchStage === "witness"
      ? []
      : request.batchStage === "memory"
        ? request.participants.map(({ header }) => header.run.run)
        : (request.slots ?? [request]).map((slot) => slot.run);
  const maxRunBytes = request.plan.rules.maxRunBytes;
  let consumed = false;
  let processor;
  const envelope = await controllerSettings(request);
  if (preserve(request.plan)) {
    for (const preset of request.presets)
      assert.deepEqual(preset.controller, envelope.envelope);
  }
  try {
    const dispatch = () =>
      dispatchComparisonController(
        (grant) =>
          runWindowsComparisonJob(
            { ...request, grant },
            {
              ...envelope,
              measurementHostPath: join(scratch, "host-observations.jsonl"),
            },
            controller,
          ),
        lockPath,
        {
          onDrained: (used) => {
            consumed = used;
          },
          requireConsumption: Boolean(
            request.pilot ||
            request.batchStage ||
            isNativeTrial(request.plan) ||
            request.plan.protocol === "parser-program/1" ||
            batchReceipt ||
            request.plan.protocol === profileProtocol,
          ),
        },
      );
    if (request.batchStage) return await dispatch();
    let prepared;
    const result = await runVerifiedController(
      request,
      subject,
      async () => {
        const reply = await dispatch();
        if (request.pilot) {
          const { verifiedPilotProcessor } =
            await import("./measurement-host.mjs");
          processor = verifiedPilotProcessor(reply.processor);
          prepared = reply.prepared;
        } else prepared = reply;
        return prepared;
      },
      replay,
    );
    return batchReceipt
      ? {
          path: result,
          run: request.run,
          sha256: prepared.end.sha256,
          ...(prepared.javaSha256 && { javaSha256: prepared.javaSha256 }),
        }
      : result;
  } catch (error) {
    if (error instanceof ControllerDrainError) throw error;
    if (runs.length)
      await recoverDispatch(
        error,
        directory,
        runs,
        consumed,
        maxRunBytes,
        prompt,
      );
    throw error;
  } finally {
    // The protected result is available only after the one-use controller
    // grant has drained. Retain committed prefixes even if a later rename
    // fails. Never discover, recover or copy a partial from this path.
    if (request.pilot && consumed && processor)
      checkpoint?.({ roster: runs, processor });
  }
}

// Route only the failed append under the caller's existing host lock. A
// successful retry leaves a partial and the original command still fails.
async function recoverDispatch(
  error,
  directory,
  runs,
  retry,
  maxRunBytes,
  prompt,
  owner,
) {
  if (retry) {
    const local = appendFailureFrame(error);
    const frame = local ?? error.cause?.stdout;
    const run =
      runs.find(
        (id) =>
          typeof frame === "string" &&
          frame.startsWith('["append/1","' + id + '",'),
      ) ?? runs[0];
    await retryFailedAppend(error, {
      directory,
      run,
      maxRunBytes,
      validate: (bytes, id) => validateAppend(bytes, id, owner, Boolean(local)),
      prompt,
    });
  }
  const partials = runs
    .map((id) => join(directory, id + ".partial.jsonl"))
    .filter((path) => existsSync(path));
  if (partials.length) error.partial = partials.join(", ");
}

/** Snapshot owner identities before launch. Only the drained child may
 * supply stdout. Owner terminals require a private appender error. */
export async function dispatchMeasurement({
  lockPath,
  dispatch,
  settle,
  recovery,
  finish,
}) {
  const owner = structuredClone(recovery);
  const { directory } = owner;
  const runs = owner.dispatch?.roster ?? owner.runs;
  let consumed, result;
  try {
    result = await dispatchComparisonController(dispatch, lockPath, {
      requireConsumption: true,
      onDrained: (used) => {
        consumed = used;
      },
    });
  } catch (error) {
    if (consumed === undefined || error instanceof ControllerDrainError)
      throw error;
    try {
      await settle();
    } catch (cause) {
      error.settlementFailure = cause;
    }
    await recoverDispatch(
      error,
      directory,
      runs,
      consumed && !appendFailureFrame(error),
      runLimit,
      undefined,
      owner,
    );
    throw error;
  }
  let settled = false;
  try {
    await settle();
    settled = true;
    return await finish(result);
  } catch (error) {
    await recoverDispatch(
      error,
      directory,
      runs,
      settled && consumed && Boolean(appendFailureFrame(error)),
      runLimit,
      undefined,
      owner,
    );
    throw error;
  }
}

/** Bind the campaign identity at both ends of the controller handoff. */
function participantHeader(
  { campaign, follows = null, share, attempt, assignment, slots },
  position,
) {
  return {
    run: slots[position].run,
    roster: slots.map((slot) => slot.run),
    campaign,
    share,
    attempt,
    assignment,
    control: position === 0,
    package: position || 1,
    follows,
  };
}

/** Authenticate all results before publishing even the first file. */
export async function runVerifiedController(
  request,
  subject,
  dispatch,
  replay,
) {
  const { plan, cases, directory, run, requests, slots } = request;
  const digest = planDigest(plan, cases);
  const trial = isProgramTrial(plan) || isNativeTrial(plan);
  checkDispatchMode(plan, slots);
  const position = preserveTrialPosition(request);
  if (position) await verifyTrialStart(request, position, replay);
  else if (preserve(plan)) {
    assert.ok(slots, "Preserve loads require a campaign");
    await verifyPreserveAdmission(request, replay);
  }
  if (slots) await checkParticipants(request);
  if (trial) checkRequests(cases, requests, plan);
  const owners = slots
    ? slots.map((_, position) => ({
        ...participantHeader(request, position),
        plan: digest,
      }))
    : [{ run, plan: digest, ...(position && { package: position }) }];
  async function verifyAll(when) {
    for (const [i, owner] of owners.entries()) {
      const participant = slots ? subject[i] : subject;
      const identity = plan.packages[(owner.package ?? 1) - 1];
      assert.equal(
        trial ? await participant.verify(request) : await participant.verify(),
        identity.contentSha256 ??
          identity.orderedIdentity ??
          identity.installed,
        "Installed content changed " + when + " measurement",
      );
    }
  }
  const method = { harness: plan.harness, code: plan.code };
  await verifyAll("before");
  await checkHarness(method);
  let prepared;
  try {
    prepared = await dispatch();
  } catch (error) {
    if (error instanceof ControllerDrainError) throw error;
    // A killed controller or truncated Job diagnostic may never report its filename.
    const openings = owners
      .map((owner) => join(directory, owner.run + ".opening"))
      .filter((path) => existsSync(path));
    if (openings.length) error.opening = openings.join(", ");
    throw error;
  }
  await verifyAll("after");
  if (preserve(plan) && !position)
    await verifyPreserveAdmission(request, replay, true);
  else if (!trial) await verifyInputs(requests);
  await checkHarness(method);
  if (
    (plan.protocol === "api-batch/1" || isNativeTrial(plan)) &&
    plan.engine === "java"
  ) {
    const { javaSha256, ...handoff } = prepared;
    const record = verifyPreparedRun(directory, owners[0], handoff);
    const environment = isNativeTrial(plan)
      ? await (await import("./native-trial.mjs")).verifyNativeTrial(request)
      : await (await import("./batch-plan.mjs")).batchJavaEnvironment(request);
    const { admitBenchmarkReference } =
      await import("../owlapi-reference/comparison-oracle.mjs");
    const { reopenBatchJava, retainBatchLaunch } =
      await import("./batch-java.mjs");
    const reference = await admitBenchmarkReference(
      environment,
      request.scratch,
    );
    if (plan.jvmProof && record.workers.some((worker) => worker.jvm))
      await retainBatchLaunch(directory, record.run.run, reference, javaSha256);
    await reopenBatchJava(directory, record, reference, javaSha256);
    prepared = handoff;
  }
  if (plan.protocol === profileProtocol) {
    const record = verifyPreparedRun(directory, owners[0], prepared);
    const { reopenProfile } = await import("./profile-owner.mjs");
    await reopenProfile(directory, record, requests[0].options);
  }
  if (!slots) return commitPreparedRun(directory, owners[0], prepared);
  if (!Array.isArray(prepared) || prepared.length !== owners.length)
    throw Error("Incomplete campaign handoff");
  for (const [i, owner] of owners.entries())
    verifyPreparedRun(directory, owner, prepared[i]);
  return owners.map((owner, i) =>
    commitPreparedRun(directory, owner, prepared[i]),
  );
}

/** Only an admitted Windows controller may obtain the production launcher.
 * Hold its grant until the controller has published the prepared result. */
export async function runInstalledSchedule(
  request,
  environment,
  grant,
  publish,
  replay,
) {
  requireMeasurementHost();
  return withComparisonController(grant ?? {}, async () => {
    if (request.batchStage || request.plan.protocol === "api-batch/1") {
      const expected = await controllerSettings(request);
      for (const key of [
        "memoryBudgetMiB",
        "nodeHeapMiB",
        "javaHeapMiB",
        "envelopeName",
        "javaInitialHeapMiB",
        "javaCollector",
      ])
        assert.equal(
          environment[key],
          expected[key],
          "Changed batch Job " + key,
        );
      for (const key of ["envelope", "comparisonBudget"])
        assert.ok(
          jsonEquals(environment[key] ?? null, expected[key] ?? null),
          "Changed batch Job " + key,
        );
    }
    if (request.batchStage) {
      const host = await measurementHost(environment);
      assert.ok(host.environment.qos);
      await publish(await installedBatchStage(request, host));
      return;
    }
    if (
      !request.slots &&
      !preserve(request.plan) &&
      !isProgramTrial(request.plan)
    )
      checkRequests(request.cases, request.requests, request.plan);
    const host = await measurementHost(environment);
    await publish(
      await runInstalledProtocol(request, host, prepareWorker, replay),
    );
  });
}

/** Check the installation before opening the run, before each dispatch and
 * after the final observation. The caller prepares a sampler per attempt
 * without launching the worker until the observation window opens. */
export async function runInstalledProtocol(
  request,
  host,
  prepareSampler,
  replay,
) {
  if (typeof prepareSampler !== "function")
    throw Error("Missing worker sampler");
  const { plan, cases, directory, slots } = request;
  checkDispatchMode(plan, slots);
  if (!host.environment.qos) throw Error("Missing controller QoS observation");
  let processor;
  if (request.pilot !== undefined) {
    assert.equal(request.pilot, true);
    assert.ok(slots && isCurrentLoad(plan, "scheduled"));
    const { verifyPilotHost } = await import("./measurement-host.mjs");
    processor = await verifyPilotHost(
      host,
      (await controllerSettings(request)).envelope,
    );
  }
  if (slots) await checkParticipants(request);
  const trialPosition = preserveTrialPosition(request);
  let authorize;
  if (preserve(plan)) {
    planDigest(plan, cases);
    if (trialPosition)
      await verifyTrialStart(request, trialPosition, replay, host.environment);
    else {
      assert.equal(slots?.length, 3, "Expected control and two subjects");
      await verifyPreserveAdmission(request, replay, false, host.environment);
    }
    const positions = trialPosition ? [trialPosition] : [1, 2];
    assert.equal(request.presets.length, positions.length);
    authorize = async (number) => {
      const admitted = await preserveLoadWorkerFlags(
        presetRequest(plan, number),
        request.presets[positions.indexOf(number)],
        host,
      );
      assert.deepEqual(admitted, ["--expose-gc", comparisonNodeHeapFlag(512)]);
      return admitted;
    };
  }
  const participants = [];
  for (const [position, slot] of (slots ?? [request]).entries()) {
    const header = slots
      ? participantHeader(request, position)
      : {
          run: request.run,
          campaign: null,
          follows: null,
          share: 1,
          attempt: 1,
          control: false,
          package: trialPosition || 1,
        };
    if (isNativeTrial(plan)) {
      checkRequests(cases, request.requests, plan);
      const run = standaloneRun(plan, header, host);
      run.plan = planDigest(plan, cases);
      const { batchHandoff } = await import("./batch-java.mjs");
      const pins = [];
      const launch = await nativeLauncher(request, run, prepareSampler, pins);
      const writer = await createRun(directory, { plan, cases, run });
      await runSchedule(writer, host, request, run.environment, launch);
      return batchHandoff(writer.prepare(), pins);
    }
    if (isProgramTrial(plan)) {
      checkRequests(cases, request.requests, plan);
      if (plan.protocol === profileProtocol) {
        assert.equal(
          prepareSampler,
          prepareWorker,
          "Missing protected profile launcher",
        );
        const { runProtectedProfile } = await import("./profile-owner.mjs");
        return runProtectedProfile(
          request,
          standaloneRun(plan, header, host),
          host,
          { observeWindow, appendObservedWorker },
        );
      }
      return runProgramTrial(request, host, prepareSampler, header);
    }
    participants.push(
      await installedParticipant(
        request,
        slot,
        header,
        host,
        prepareSampler,
        authorize,
        trialPosition,
      ),
    );
  }
  await checkHarness(plan);
  for (const participant of participants)
    participant.writer = await createRun(directory, {
      plan,
      cases,
      run: participant.run,
    });
  const [first] = participants;
  if (trialPosition) await runPreserveTrialSchedule(request, first, host);
  else if (slots) await runPairedSchedule(request, participants, host);
  else
    await runSchedule(
      first.writer,
      host,
      request,
      first.environment,
      first.launch,
    );
  for (const participant of participants) await participant.checkInstalled();
  const prepared = slots
    ? participants.map((p) => p.writer.prepare())
    : first.writer.prepare();
  return request.pilot ? { processor, prepared } : prepared;
}

async function installedParticipant(
  request,
  slot,
  header,
  host,
  prepareSampler,
  authorize,
  trialPosition,
) {
  const { plan, cases, slots } = request;
  const env = workerEnvironment();
  const local = {
    ...slot,
    plan,
    scratch: slots ? join(request.scratch, slot.run) : request.scratch,
    resolutionMethod: methodForRun(plan, header),
  };
  const checkInstalled = async () => {
    const files = await verifiedRuntimeFiles(
      local.consumerDirectory,
      local.controlDigest,
    );
    assert.equal(
      comparisonIdentity(files),
      plan.packages[header.package - 1].installed,
      "Installed content changed",
    );
    return files;
  };
  const checkSeries = async () => {
    const identity = plan.packages[header.package - 1];
    if (identity.archive) {
      const archive = join(dirname(local.consumerDirectory), "package.tgz");
      assert.equal(
        sha256(await readFile(archive)),
        identity.archive,
        "Staged archive changed",
      );
    }
    if (!header.control) await authorize(header.package);
    return checkInstalled();
  };
  const files = authorize ? await checkSeries() : await checkInstalled();
  // Only the first subject also runs apibinding controls.
  const rootOnly = trialPosition || (authorize && header.package === 2);
  const environment = {
    ...host.environment,
    resolvedModule: rootOnly
      ? await binding(local, env, "root")
      : await binding(local, env),
  };
  if (authorize && !header.control) {
    // The control still uses the ordinary apibinding probe and load clock.
    const root = rootOnly
      ? environment.resolvedModule
      : await binding(local, env, "root");
    assert.equal(root, "index.js");
    local.preserve = {
      authorize: () => authorize(header.package),
      source: plan.packages[header.package - 1].source,
      run: header,
    };
  }
  const run = { t: "run", ...header, environment };
  if (
    slots &&
    plan.protocol !== "comparison-load/1" &&
    campaignRunBytes(plan, cases, run) > plan.rules.maxRunBytes
  )
    throw Error("Run exceeds size limit");
  if (slots) await mkdir(local.scratch);
  const runtimeIndex = await writeRuntimeIndex(
    join(local.scratch, slot.run + ".runtime.json"),
    files,
    local.runtimeEdges,
  );
  return {
    run,
    environment,
    checkInstalled: authorize ? checkSeries : checkInstalled,
    launch: (entry, round) =>
      observe(
        local,
        entry,
        round,
        env,
        environment,
        checkInstalled,
        runtimeIndex,
        prepareSampler,
      ),
  };
}

/** The private request crosses the Job boundary as JSON. Derive the
 * treatment roster again on each side, without trusting supplied slots. */
export function blockRequest(input) {
  const request = JSON.parse(canonicalJson(input));
  const { plan, cases, measurement, controls } = request;
  assert.equal(plan.protocol, "comparison-load/1");
  planDigest(plan, cases);
  const turns = blockDispatch(plan, cases);
  if (Object.hasOwn(request, "turns"))
    assert.ok(jsonEquals(request.turns, turns), "Changed block slots");
  request.turns = turns;
  assert.ok(
    jsonEquals(
      measurement.roster,
      turns.map(({ slot: { caseId, sampleId } }) => ({ caseId, sampleId })),
    ),
    "Changed measurement roster",
  );
  assert.ok(
    jsonEquals(measurement.requestedProtocol, plan.performanceProtocol),
  );
  assert.ok(jsonEquals(measurement.sourceTiming, plan.sourceTiming ?? null));
  const rows = cases.filter((row) => row.control);
  assert.equal(controls.length, rows.length);
  checkRequests(rows, controls, plan);
  return request;
}

async function verifyBlockSources(request) {
  const { installations, plan, controls, measurement } = request;
  assert.equal(measurement.protectedJob, true);
  assert.equal(measurement.platform, "win32");
  const js = plan.packages.filter(
    (subject) => subject.source !== "java-release",
  );
  assert.equal(installations.length, js.length + 1);
  await checkRoots(installations);
  for (const [i, slot] of installations.entries()) {
    const identity = js[Math.max(i - 1, 0)];
    assert.ok(jsonEquals(slot.identity, identity));
    const files = await verifiedRuntimeFiles(
      slot.consumerDirectory,
      slot.controlDigest,
    );
    assert.equal(comparisonIdentity(files), identity.installed);
    if (identity.archive)
      assert.equal(
        sha256(
          await readFile(join(dirname(slot.consumerDirectory), "package.tgz")),
        ),
        identity.archive,
      );
    if (i)
      assert.equal(
        await binding(slot, workerEnvironment(), "root"),
        "index.js",
      );
  }
  await verifyInputs(controls);
  await checkHarness(plan);
}

/** Only the Job observes its process QoS. All other fields, including the
 * private installations and original attempt identity, come from the owner. */
export function reconcileBlock(request, result) {
  const expected = blockRequest(request);
  assert.ok(!Object.hasOwn(expected.dispatch, "environment"));
  assert.deepEqual(Object.keys(result).sort(), [
    "handoffs",
    "headers",
    "request",
  ]);
  expected.dispatch.environment = result.request.dispatch.environment;
  assert.ok(jsonEquals(expected, result.request), "Changed controller request");
  const headers = blockHeaders(
    expected.plan,
    expected.cases,
    expected.dispatch,
  );
  assert.ok(jsonEquals(headers, result.headers), "Changed controller headers");
  return { expected, headers };
}

/** Internal adapter for the existing comparison owner under its host lock.
 * dispatch runs the protected worker. After drain, settle seals the native
 * stream and reopen must independently reconstruct the block
 * from the original selection, installed subjects, Java, pilot and model
 * receipts. Its ordered native samples are in-memory evidence only. It
 * receives neither the controller result nor any controller pass flags.
 * Never route a comparison envelope through campaign-cli. */
export async function measureBlock({
  lockPath,
  request,
  settings,
  environment,
  output,
  dispatch,
  recovery,
  settle,
  reopen,
}) {
  requireMeasurementHost();
  const origin = usesJavaRdfLoad(request, environment)
    ? { ...snapshotCampaign(request, environment), output }
    : structuredClone({ request, environment, output });
  origin.settings = structuredClone(settings);
  assert.equal(origin.environment.measurement.protectedJob, true);
  assert.equal(origin.environment.measurement.platform, "win32");
  assert.ok(
    origin.environment.measurementHostPath &&
      origin.environment.memoryGuard !== false,
  );
  assert.equal(typeof reopen, "function");
  await verifyBlockLaunch(origin);
  return dispatchMeasurement({
    lockPath,
    dispatch,
    settle,
    recovery,
    async finish(reply) {
      const result = JSON.parse(canonicalJson(reply));
      const originals = structuredClone(await reopen(structuredClone(origin)));
      const { expected, headers } = reconcileBlock(originals.block, result);
      await verifyBlockSources(expected);
      const { launch, telemetry, reserve } = await inspectBlockHost(expected, {
        ...origin,
        binding,
      });
      const owners = headers.map(({ run }) => run);
      return commitDrainedRuns(
        expected.directory,
        owners,
        result.handoffs,
        owners.map(() => ({
          t: "receipt",
          drained: true,
          launch,
          telemetry,
          reserve,
        })),
        originals.previous,
        blockReadings(
          headers,
          expected.turns,
          originals.samples,
          originals.jvm,
        ),
      );
    },
  });
}

/** Project independent native receipts through the same slot validation
 * before comparing them to the complete physical prefixes. */
export function blockReadings(headers, turns, samples, jvm = []) {
  assert.equal(samples.length, turns.length);
  let finish = 0;
  return turns.map((turn, i) => {
    const header = headers.find(({ run }) => run.role === turn.role);
    const row = blockWorker(header, turn.n, samples[i], finish, turns, jvm[i]);
    finish = samples[i].workerWindow.finishedAtMs;
    return row;
  });
}

/** The existing comparison worker admits treatment inside the Job. Only
 * the control copy and candidate need the apibinding subpath. */
export async function runBlockController(environment, grant, publish, admit) {
  requireMeasurementHost();
  return withComparisonController(grant ?? {}, async () => {
    const host = await measurementHost(environment);
    assert.ok(host.environment.qos);
    const { block, ...workload } = await admit(host);
    const request = blockRequest(block);
    assert.ok(!Object.hasOwn(request.dispatch, "environment"));
    const verify = async () => {
      await verifyBlockSources(request);
      await workload.verify();
    };
    await verify();
    const launchers = [];
    for (const slot of request.installations.slice(0, 2)) {
      const run = request.dispatch.roster[launchers.length];
      const participant = await installedParticipant(
        {
          ...request,
          slots: request.installations,
          scratch: dirname(slot.consumerDirectory),
        },
        { ...slot, run },
        { run, package: 1, control: !launchers.length },
        host,
        prepareWorker,
      );
      assert.ok(participant.environment.resolvedModule);
      request.dispatch.environment ??= participant.environment;
      assert.deepEqual(participant.environment, request.dispatch.environment);
      launchers.push(participant.launch);
    }
    const headers = blockHeaders(request.plan, request.cases, request.dispatch);
    const handoffs = await runBlockProtocol(request, host, {
      ...workload,
      verify,
      launchers,
    });
    await publish({ request, headers, handoffs });
  });
}

/** Run all prechecks first. Then stream the exact legacy order into the
 * participant files, followed by conventional timed controls. Return only
 * physical handoffs. A thrown error leaves all flushed prefixes in place. */
export async function runBlockProtocol(
  input,
  host,
  { environment, launchers, sample, seal, verify },
) {
  const request = blockRequest(input);
  const headers = blockHeaders(request.plan, request.cases, request.dispatch);
  const { plan, cases, turns, directory, controls } = request;
  const entries = cases.filter((row) => !row.control);
  const rows = cases.filter((row) => row.control);
  assert.ok(
    jsonEquals(environment.performanceProtocol, plan.performanceProtocol),
    "Unadmitted block slots",
  );
  assert.ok(
    jsonEquals(environment.sourceTiming ?? null, plan.sourceTiming ?? null),
  );
  assert.ok(
    jsonEquals(environment.balanced?.plan ?? null, plan.balanced ?? null),
  );
  assert.ok(!environment.isolatedLoad);
  environment = {
    ...environment,
    javaLoadSeries:
      plan.engine === "mixed" ? planJavaLoadSeries(entries) : null,
  };
  const expected = entries.flatMap(({ caseId }) =>
    plannedLoadWorkers(caseId, environment).groups.flatMap(
      ({ positions }) => positions,
    ),
  );
  assert.ok(
    jsonEquals(
      expected,
      turns.map(({ slot }) => slot),
    ),
    "Unadmitted block slots",
  );
  assert.equal(launchers.length, 2);
  assert.equal(typeof sample, "function");
  for (const launch of launchers) assert.equal(typeof launch, "function");
  await verify();
  const participants = [];
  for (const header of headers) {
    participants.push({
      header,
      writer: await createRun(directory, header),
      environment: header.run.environment,
      launch: launchers[participants.length],
    });
  }
  let index = 0;
  let finish = 0;
  async function treatment() {
    for (const entry of entries) {
      await observeLoadWorkers(
        entry.caseId,
        environment,
        async (slot) => {
          const turn = turns[index];
          assert.equal(turn?.case, entry.n, "Unexpected treatment case");
          assert.ok(jsonEquals(slot, turn.slot), "Unexpected treatment slot");
          const { header, writer } = participants.find(
            ({ header }) => header.run.role === turn.role,
          );
          writer.beforeLaunch(entry.n, undefined, turn.n);
          let jvm;
          const observed = structuredClone(
            await sample(
              structuredClone(entry),
              slot,
              structuredClone(turn),
              (value) => {
                jvm = structuredClone(value);
              },
            ),
          );
          assert.ok(jsonEquals(slot, turn.slot), "Changed treatment slot");
          const row = blockWorker(header, turn.n, observed, finish, turns, jvm);
          await writer.append(row);
          finish = observed.workerWindow.finishedAtMs;
          index++;
          return observed;
        },
        seal && ((...series) => seal(structuredClone(entry), ...series)),
      );
    }
    assert.equal(index, turns.length, "Incomplete block schedule");
    await verify();
    return index;
  }
  await runPairedSchedule(
    {
      plan,
      cases: rows,
      requests: controls,
      assignment: rows.map(({ n }) => n),
      share: 1,
    },
    participants.slice(0, 2),
    host,
    treatment,
  );
  await verify();
  return participants.map(({ writer }) => writer.handoff());
}

const parserWorker = fileURLToPath(
  new URL("./parser-worker.mjs", import.meta.url),
);

async function verifyTrial(request) {
  if (request.plan.protocol === "api-batch/1") {
    const { verifyBatchTrial } = await import("./batch-plan.mjs");
    return verifyBatchTrial(request);
  }
  const { verifyParserTrial } = await import("./parser-plan.mjs");
  await verifyParserTrial(request);
}

async function prepareParser(
  payload,
  { scratch, plan },
  heapMiB,
  prepareSampler,
) {
  const { subject, sampleId } = payload;
  const path = join(scratch, "parser-" + (Number(sampleId) - 1) + ".json");
  await writeFile(path, JSON.stringify(payload), { flag: "wx" });
  const digest = comparisonIdentity(payload);
  const sample = prepareSampler({
    heapFlag: comparisonNodeHeapFlag(heapMiB),
    nodeArguments: subject.nodeArguments,
    maxBuffer: plan.rules.maxRunBytes,
    digest,
    path,
    options: {
      env: workerEnvironment(),
      cwd: scratch,
      killSignal: "SIGKILL",
    },
  });
  const stream = parserProgress(payload);
  return {
    stream,
    launch: () => sample(payload, "warm", subject.timeoutMs, stream),
    async check() {
      assert.equal(
        comparisonIdentity(JSON.parse(await readFile(path, "utf8"))),
        digest,
        "Changed parser launch request",
      );
    },
  };
}

function nativeReason(error) {
  if (error.workerStarted === false) return "launch";
  if (error.code === "ABORT_ERR" || error.code === "ETIMEDOUT")
    return "deadline";
  if (error.code === "ERR_WORKING_SET_OBSERVATION") return "sampler";
  if (error.code === "ERR_ASSERTION" || error instanceof SyntaxError)
    return "verification";
  return "process";
}

async function nativeLauncher(request, run, prepareSampler, pins) {
  const { retainBatchJava } = await import("./batch-java.mjs");
  const { verifyNativeTrial } = await import("./native-trial.mjs");
  const check = () => verifyNativeTrial(request);
  const environment = await check();
  assert.equal(
    run.environment.jobMiB,
    environment.memoryBudgetMiB,
    "Unexpected native Job budget",
  );
  assert.equal(
    run.environment.heapMiB,
    environment.nodeHeapMiB,
    "Unexpected native controller heap",
  );
  const native = await prepareSampler({
    native: {
      environment,
      directory: request.scratch,
      identity: request.plan.packages[0],
    },
  });
  return async (slot, round, n) => {
    const { row, input } = slot;
    const directory = join(request.scratch, "load-" + row.n + "-" + round);
    await mkdir(directory);
    const payload = {
      ...nativeDispatch(run, row, round),
      directory,
      definition: input.definition,
    };
    await check();
    if (round === 0) {
      let expected, reason;
      try {
        expected = await native.precheck(payload);
      } catch (error) {
        const { NativeLoadRefusal } = await import("./native-load.mjs");
        reason =
          error instanceof NativeLoadRefusal
            ? error.refusal
            : nativeReason(error);
      }
      await check();
      return { expected, outcome: nativeOutcome(run, row, expected, reason) };
    }
    const { launch, takeJava } = await native.prepare({
      limits: workerJvmLimits(request.plan),
      ...payload,
      metric: row.metric,
      expected: slot.expected,
      timeoutMs: 120_000,
    });
    const { start, ms, finish, sample } = await observeWindow(
      launch,
      (error) => {
        if (error.workerStarted === undefined) throw error;
        return {
          sample: {
            reason: nativeReason(error),
            levels: error.progress,
            checkpoints: error.checkpoints,
          },
        };
      },
    );
    const { levels, checkpoints, reason } = sample;
    let jvm;
    if (needsStreamJvm(sample))
      jvm = await takeJava(async (path, pin) => {
        pins.push(
          await retainBatchJava(request.directory, run.run, n, path, pin),
        );
      });
    const reading = nativeWorker(run, row, {
      jvm,
      n,
      round,
      ...(reason !== "launch" && { start, ms }),
      levels,
      checkpoints,
      reason,
    });
    return { reading, finish, verify: check };
  };
}

async function prepareNative({ environment, directory, identity }) {
  const { compileNativeLoads, precheckNativeLoad, prepareNativeLoad } =
    await import("./native-load.mjs");
  const java = await compileNativeLoads(environment, directory, identity);
  return {
    precheck: (payload) => precheckNativeLoad({ ...payload, java }),
    prepare: (payload) => prepareNativeLoad({ ...payload, java }),
  };
}

function standaloneRun(plan, header, host) {
  const environment = { ...host.environment };
  delete environment.clock;
  delete environment.sampler;
  return {
    t: "run",
    ...header,
    subject: comparisonIdentity(plan.packages[0]),
    environment,
  };
}

async function runProgramTrial(request, host, prepareSampler, header) {
  const { plan, cases, directory } = request;
  const [subject] = plan.packages;
  const run = standaloneRun(plan, header, host);
  const { environment } = run;
  const { heapMiB } = environment;
  await verifyTrial(request);
  const writer = await createRun(directory, { plan, cases, run });
  for (let idleRetries = 0; ; idleRetries++) {
    writer.beforeLaunch(1, 1);
    const payload = {
      ...programWorkerIdentity(cases[0], header.run, idleRetries),
      row: cases[0],
      qos: environment.qos,
      ...(plan.engine === "javascript" &&
        plan.protocol === "api-batch/1" && { nodeHeapMiB: heapMiB }),
      subject,
    };
    const batch = plan.protocol === "api-batch/1";
    const { launch, stream, check, takeJava } = batch
      ? await (
          await import("./batch-launch.mjs")
        ).prepareBatch(request, payload, heapMiB, prepareSampler)
      : await prepareParser(payload, request, heapMiB, prepareSampler);
    await verifyTrial(request);
    await check();
    const {
      start,
      ms,
      finish,
      sample: reading,
    } = await observeWindow(launch, (error) => {
      if (error.workerStarted === undefined) throw error;
      return {
        sample: stream.failed(
          !error.workerStarted
            ? "launch"
            : error.code === "ABORT_ERR"
              ? "timeout"
              : "exit",
        ),
      };
    });
    if (reading.checkpoints) {
      assert.deepEqual(reading.checkpoints, []);
      delete reading.checkpoints;
    }
    await check();
    await verifyTrial(request);
    if (
      !batch &&
      reading.status === "refused" &&
      reading.reason === "idle" &&
      idleRetries < 4
    ) {
      await delay(2_000);
      continue;
    }
    const pins = [];
    let handoff;
    if (batch && plan.engine === "java" && reading.status === "completed") {
      const { batchHandoff, retainBatchJava } =
        await import("./batch-java.mjs");
      reading.jvm = await takeJava(async (path, pin) => {
        pins.push(await retainBatchJava(directory, run.run, 1, path, pin));
      });
      handoff = batchHandoff;
    }
    const timing =
      reading.reason === "launch" ? {} : { start, ms, idleRetries };
    await appendObservedWorker(
      writer,
      host,
      { t: "worker", n: 1, case: 1, round: 1, ...timing, ...reading },
      finish,
    );
    const prepared = writer.prepare();
    return handoff ? handoff(prepared, pins) : prepared;
  }
}

async function observePreserve(participant, host, row, input, round, n) {
  participant.writer.beforeLaunch(row.n, round, n);
  const { sample, start, finish, ms } = await participant.launch(
    { row, input, n },
    round,
  );
  const timing = sample.reason === "launch" ? {} : { start, ms };
  await appendObservedWorker(
    participant.writer,
    host,
    {
      t: "worker",
      n,
      case: row.n,
      round,
      ...preserveDispatch(participant.run, row.n, round),
      ...timing,
      ...sample,
    },
    finish,
  );
}

export async function runPreserveTrialSchedule(
  { cases, requests },
  participant,
  host,
) {
  const { capturePinDrift } = await import("./preserve-trials.mjs");
  const rows = preserveTrialCases(cases);
  for (const [i, row] of rows.entries())
    await observePreserve(
      participant,
      host,
      row,
      requests[row.n - 1],
      1,
      i + 1,
    );
  const mapped = rows[1];
  await participant.writer.append(
    await capturePinDrift(mapped, requests[mapped.n - 1]),
  );
}

/** Finish all prechecks before observing a timed group. A refusal removes
 * just that participant. An instrument loss replaces the entire group. */
export async function runPairedSchedule(
  { plan, cases, requests, share, assignment },
  participants,
  host,
  treatment,
) {
  const selected = new Set(assignment);
  const ready = new Map();
  const correction = preserve(plan);
  for (const [i, row] of cases.entries()) {
    if (row.share !== share || !selected.has(row.n)) continue;
    if (correction && !row.control) continue;
    const entries = new Map();
    ready.set(row.n, entries);
    for (const [position, participant] of participants.entries()) {
      if (row.control ? position > 1 : position === 0) continue;
      const slot = await precheck(participant, row, requests[i]);
      if (slot) entries.set(position, slot);
    }
  }
  if (treatment && [...ready.values()].some((entries) => entries.size !== 2))
    throw Error("Incomplete comparison control prechecks");
  let n = treatment ? await treatment() : 0;
  if (correction) {
    // The control prechecks are now durable. Neither series has replacements.
    // Recheck both installed exports at each boundary, including the crossover.
    const checkExports = async () => {
      for (const participant of participants)
        await participant.checkInstalled();
    };
    let series;
    for (const turn of correctionLoads(plan.confirmation?.case)) {
      if (turn.series !== series) {
        await checkExports();
        series = turn.series;
      }
      const participant = participants[turn.package];
      const row = cases[turn.case - 1];
      const input = requests[turn.case - 1];
      const round = turn.round + (series === "reverse" ? 5 : 0);
      await observePreserve(participant, host, row, input, round, ++n);
    }
    await checkExports();
  }
  await observeWorkerGroups(
    pairedRounds(plan, cases, share, [...ready.keys()]),
    ({ case: number, round }, position) => {
      const slot = ready.get(number).get(position);
      if (slot) return { participant: participants[position], slot, round };
    },
    ({ participant, slot, round }, number) =>
      recordWorker(participant, host, slot, round, number),
    n,
  );
}

async function precheck({ writer, launch, environment }, row, input) {
  const slot = { row, input, lost: 0 };
  writer.beforeLaunch(row.n, 0);
  const result = await launch(slot, 0);
  const outcome =
    result.outcome ??
    precheckOutcome(row.n, result.sample, result.failure, environment.qos);
  await writer.append(outcome);
  if (outcome.status === "loaded")
    return { ...slot, outcome, expected: result.expected };
}

async function recordWorker(
  { writer, launch, environment },
  host,
  slot,
  round,
  n,
) {
  writer.beforeLaunch(slot.row.n, round, n);
  const result = await launch(slot, round, n);
  const { sample, failure, start, finish, ms } = result;
  const reading = result.reading ?? {
    t: "worker",
    n,
    case: slot.row.n,
    round,
    start,
    ms,
    ...(failure ??
      workerReading(sample, slot.outcome, slot.row.metric, environment.qos)),
  };
  await appendObservedWorker(writer, host, reading, finish);
  await result.verify?.();
  return reading.status === "lost";
}

/** Refuse an unrecordable launch before observing any part of that attempt.
 * A failed schedule leaves its flushed prefix for normal locked recovery. */
export async function runSchedule(
  writer,
  host,
  { plan, cases, requests },
  environment,
  launch,
) {
  const participant = { writer, launch, environment };
  const ready = [];
  for (const [i, row] of cases.entries()) {
    const slot = await precheck(participant, row, requests[i]);
    if (slot) ready.push(slot);
  }
  function* rounds() {
    for (let round = 1; round <= plan.rounds + 2; round++)
      yield { round, positions: ready };
  }
  await observeWorkerGroups(
    rounds(),
    ({ round }, slot) => {
      if (round <= plan.rounds + Math.min(slot.lost, 2)) return { slot, round };
    },
    async ({ slot, round }, n) => {
      if (await recordWorker(participant, host, slot, round, n)) slot.lost++;
    },
  );
}

/** Flush the verified worker before the host may block waiting for the next interval. */
export async function appendObservedWorker(writer, host, row, finish) {
  const { n, start } = row;
  await writer.append(row);
  const outside =
    start === undefined ? null : await host.outside(start, finish);
  await writer.append({ t: "activity", n, outside });
}

/** One launch and one observation window. Keep request preparation and identity
 * checks outside process duration and the sampler's 120 s deadline. */
async function observe(
  request,
  { row, input, outcome, n },
  round,
  env,
  environment,
  checkInstalled,
  runtimeIndex,
  prepareSampler,
) {
  const { consumerDirectory, packageDirectory, scratch, run } = request;
  const untimed = round === 0;
  const payload = {
    ...input,
    resolutionMethod: request.resolutionMethod,
    caseId: String(row.n),
    executionId: run,
    sampleId: String(round),
    runtimeIndex,
    consumerDirectory,
    packageDirectory,
    metric: row.metric,
    retainProgress: true,
    untimed,
  };
  const treatment = row.metric === "preserve-load";
  if (preserve(request.plan)) {
    assert.equal(treatment, !row.control);
    if (treatment) assert.equal(request.preserve.run.control, false);
  }
  if (treatment) {
    assert.ok(!untimed && request.preserve);
    Object.assign(payload, {
      ...preserveDispatch(request.preserve.run, row.n, round),
      entry: request.plan.treatment.entry,
      nodeHeapMiB: request.plan.treatment.nodeHeapMiB,
      exposeGc: request.plan.treatment.exposeGc,
      sampleIntervalMs: request.plan.treatment.sampleIntervalMs,
      warmups: request.plan.treatment.warmups,
      source: request.preserve.source,
      node: request.plan.treatment.node,
      protocol: request.plan.protocol,
      qos: environment.qos,
    });
  }
  const path = join(scratch, `worker-${row.n}-${round}.json`);
  await writeFile(path, JSON.stringify(payload), { flag: "wx" });
  await verifyInputs([input]);
  await checkHarness(request.plan);
  await checkInstalled();
  const sampleAttempt = prepareSampler({
    ...(treatment && {
      preserveFlags: await request.preserve.authorize(),
      digest: comparisonIdentity(payload),
      // Bound the four raw frames, including repeated dispatch fields.
      maxBuffer: 4 * preserveWorkerLimit,
    }),
    heapFlag: comparisonNodeHeapFlag(environment.heapMiB),
    path,
    // A package can ignore SIGTERM and keep the host lock past the deadline.
    options: { env, cwd: consumerDirectory, killSignal: "SIGKILL" },
  });
  if (treatment) {
    const stream = preserveProgress(payload, path, row, n, environment);
    const result = await observeWindow(
      (start, before) => {
        stream.begin(start, before);
        return sampleAttempt(payload, "warm", 120_000, stream);
      },
      (error) => ({ sample: stream.failed(error) }),
    );
    if (result.sample.checkpoints) {
      assert.deepEqual(result.sample.checkpoints, []);
      delete result.sample.checkpoints;
    }
    return result;
  }
  const stream = measurementProgress(payload, environment.resolvedModule, path);
  return observeWindow(
    () => sampleAttempt(payload, untimed ? "warm" : "cold", 120_000, stream),
    (error) =>
      untimed
        ? precheckFailure(error)
        : {
            failure: workerFailure(error, outcome, row.metric, environment.qos),
          },
  );
}

async function observeWindow(launch, onFailure) {
  const start = Date.now();
  const before = performance.now();
  let sample, failure;
  try {
    sample = await launch(start, before);
  } catch (error) {
    ({ sample, failure } = onFailure(error));
  }
  const ms = performance.now() - before;
  const finish = Date.now();
  return { sample, failure, start, finish, ms };
}

// The sampler checks IDs and closure. Authenticate the attempt and retain only
// the ordered progress prefix, even if the child dies after the last operation.
// The record owner checks the complete frame (including interrupted prefixes).
export function preserveProgress(
  { caseId, executionId, sampleId, attempt },
  path,
  selected,
  n,
  environment,
) {
  let start, before;
  const validate = (reading) =>
    validatePreserveWorker(
      {
        t: "worker",
        n,
        case: selected.n,
        round: Number(sampleId),
        caseId,
        executionId,
        sampleId,
        attempt,
        start,
        ms: performance.now() - before,
        ...reading,
      },
      selected,
      { run: executionId, attempt, environment },
    );
  const progress = {};
  const guard = resolutionMonitor(path);
  const stages = ["ready", "measurement", "observation"];
  let terminal = false;
  return {
    guard,
    progress,
    begin(epoch, monotonic) {
      start = epoch;
      before = monotonic;
    },
    accept(message, count) {
      const { kind, ...body } = message;
      assert.equal(count, 0);
      assert.ok(!terminal);
      for (const [key, expected] of Object.entries({
        caseId,
        executionId,
        sampleId,
        attempt,
      })) {
        assert.equal(body[key], expected);
        delete body[key];
      }
      if (kind === "sample") {
        const { status, reason } = body;
        assert.deepEqual(
          body,
          reason === undefined ? { status } : { status, reason },
        );
        assert.ok(
          status === "completed"
            ? progress.observation && reason === undefined
            : status === (progress.ready ? "failed" : "refused") &&
                typeof reason === "string" &&
                !["exit", "timeout", "launch", "admission"].includes(reason),
        );
        validate({ ...progress, ...body });
        terminal = true;
        return { ...progress, ...body };
      }
      assert.ok(typeof kind === "string");
      assert.equal(kind, stages[Object.keys(progress).length]);
      if (kind !== "ready") assert.deepEqual(Object.keys(body), [kind]);
      const next = kind === "ready" ? body : body[kind];
      assert.ok(next && typeof next === "object");
      // Only advance after proving that an immediate child exit would leave
      // a valid interrupted record. No synthetic exit is ever appended.
      validate({
        ...progress,
        [kind]: next,
        status: "failed",
        reason: "timeout",
      });
      progress[kind] = next;
    },
    failed(error) {
      if (typeof error.workerStarted !== "boolean") throw error;
      return {
        ...progress,
        status: progress.ready ? "failed" : "refused",
        reason: !error.workerStarted
          ? "launch"
          : error.code === "ABORT_ERR"
            ? "timeout"
            : "exit",
      };
    },
  };
}

const preserveWorker = fileURLToPath(
  new URL("./preserve-worker.mjs", import.meta.url),
);

// Keep the worker entry and real sampler together behind controller admission.
function prepareWorker({
  heapFlag,
  path,
  options,
  nodeArguments,
  digest,
  maxBuffer,
  batch,
  native,
  preserveFlags,
}) {
  if (native) return prepareNative(native);
  if (batch) return measureComparisonWorker.bind(null, batch);
  const command = {
    file: process.execPath,
    args: preserveFlags
      ? [...preserveFlags, ...consumerEntryArgs(preserveWorker, path, digest)]
      : nodeArguments
        ? [...nodeArguments, heapFlag, parserWorker, path, digest]
        : [heapFlag, ...consumerEntryArgs(worker, path)],
    maxBuffer,
    options,
  };
  return measureComparisonWorker.bind(null, command);
}
