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
import { verifyInputs } from "./verify-inputs.mjs";
import { loadingInputs } from "./input-identity.mjs";
import { selectComparisonEnvelope } from "../owlapi-reference/comparison-envelopes.mjs";
import {
  comparisonNodeHeapFlag,
  runWindowsComparisonJob,
} from "../owlapi-reference/comparison-job.mjs";
import { measureComparisonWorker } from "../owlapi-reference/comparison-performance.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { verifiedRuntimeFiles, writeRuntimeIndex } from "./runtime-index.mjs";
import { measurementHost } from "./measurement-host.mjs";
import {
  campaignRunBytes,
  verifyPreparedRun,
  commitPreparedRun,
  createRun,
  newRunId,
  planDigest,
  validateAppend,
} from "./records.mjs";
import { methodForRun, pairedRounds, validControlsV2 } from "./pairing.mjs";
import { checkHarness } from "./plan.mjs";
import {
  appendFailureFrame,
  reportAppendFailure,
  retryFailedAppend,
} from "./append-recovery.mjs";
import { workerEnvironment } from "./worker-environment.mjs";
import { consumerEntryArgs } from "./consumer-entry.mjs";
import {
  measurementProgress,
  precheckFailure,
  precheckOutcome,
  workerFailure,
  workerReading,
} from "./worker-readings.mjs";

const controller = fileURLToPath(import.meta.url);
const worker = fileURLToPath(new URL("./worker.mjs", import.meta.url));

/** Node selects conditional exports at startup. Probe once with the same
 * environment as every launch, outside all worker observation windows. */
async function binding({ consumerDirectory, packageDirectory }, env) {
  const probe = fileURLToPath(new URL("./binding-probe.mjs", import.meta.url));
  const path = JSON.parse(
    execFileSync(process.execPath, consumerEntryArgs(probe), {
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

function isProgramTrial({ protocol }) {
  return protocol === "parser-program/1" || protocol === "api-batch/1";
}

// Check the full selection before admission and again across the Windows Job handoff.
function checkRequests(cases, requests, plan) {
  if (plan.protocol === "api-batch/1") {
    assert.equal(cases.length, 1);
    assert.equal(requests.length, 1);
    // Full reconstruction, including the private coordinate, is asynchronous
    // and runs on both sides of the handoff before opening any records.
    assert.deepEqual(
      Object.keys(requests[0]).sort(),
      plan.engine === "javascript"
        ? ["binding", "scratch", "values"]
        : ["scratch", "values"],
    );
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

/** Run under one Job admission on Windows.
 * Errors after opening a run leave its partial for the next recovery pass. */
export async function measureRun({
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
  return dispatchJob(request, subject, lockPath, prompt);
}

/** One Job per share under the caller's lock. Return paths in subject order:
 * independent control copy first, then packages 1 through N. */
export async function measureShare({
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
}) {
  requireMeasurementHost();
  planDigest(plan, cases);
  if (
    plan.schema !== 2 ||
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
  });
  await checkParticipants(request);
  return dispatchJob(request, subjects, lockPath, prompt);
}

// Enforce the control contract on both sides of the controller handoff.
function checkCampaignInputs({ cases, requests, share, assignment, plan }) {
  checkRequests(cases, requests, plan);
  const selected = new Set(assignment);
  const controls = cases.filter(
    (row) => row.control && row.share === share && selected.has(row.n),
  );
  if (!validControlsV2(controls)) throw Error("Invalid v2 campaign controls");
}

// Resolve the actual installation roots so aliases cannot supply both arms.
async function checkParticipants(request) {
  const { plan, slots } = request;
  checkCampaignInputs(request);
  if (
    plan.schema !== 2 ||
    slots.length !== plan.packages.length + 1 ||
    new Set(slots.map((slot) => slot.run)).size !== slots.length
  )
    throw Error("Invalid campaign slots");
  if (plan.methods) {
    assert.deepEqual(
      plan.methods,
      ["indexed", "physical"],
      "Unexpected timing methods",
    );
    assert.deepEqual(
      plan.packages[0],
      plan.packages[1],
      "Timing methods require identical packages",
    );
  }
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

async function dispatchJob(request, subject, lockPath, prompt) {
  const { directory, scratch } = request;
  const envelope = await selectComparisonEnvelope(
    { envelopeName: request.plan.envelope },
    [],
  );
  try {
    return await runVerifiedController(request, subject, () =>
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
      ),
    );
  } catch (error) {
    if (error instanceof ControllerDrainError) throw error;
    const runs = (request.slots ?? [request]).map((slot) => slot.run);
    // Route just the failed append. The recovery owner authenticates the
    // complete frame, physical prefix and row before changing any bytes.
    const frame = appendFailureFrame(error) ?? error.cause?.stdout;
    const run =
      runs.find(
        (id) =>
          typeof frame === "string" &&
          frame.startsWith('["append/1","' + id + '",'),
      ) ?? runs[0];
    await retryFailedAppend(error, {
      directory,
      run,
      maxRunBytes: request.plan.rules.maxRunBytes,
      validate: validateAppend,
      prompt,
    });
    const partials = runs
      .map((id) => join(directory, id + ".partial.jsonl"))
      .filter((path) => existsSync(path));
    if (partials.length) error.partial = partials.join(", ");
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
export async function runVerifiedController(request, subject, dispatch) {
  const { plan, cases, directory, run, requests, slots } = request;
  const digest = planDigest(plan, cases);
  const trial = isProgramTrial(plan);
  if (trial) assert.ok(!slots, "Program trials must be standalone");
  if (slots) checkCampaignInputs(request);
  if (trial) checkRequests(cases, requests, plan);
  const owners = slots
    ? slots.map((_, position) => ({
        ...participantHeader(request, position),
        plan: digest,
      }))
    : [{ run, plan: digest }];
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
  if (!trial) await verifyInputs(requests);
  await checkHarness(method);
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
) {
  requireMeasurementHost();
  return withComparisonController(grant ?? {}, async () => {
    checkRequests(request.cases, request.requests, request.plan);
    const host = await measurementHost(environment);
    await publish(await runInstalledProtocol(request, host, prepareWorker));
  });
}

/** Check the installation before opening the run, before each dispatch and
 * after the final observation. The caller prepares a sampler per attempt
 * without launching the worker until the observation window opens. */
export async function runInstalledProtocol(request, host, prepareSampler) {
  if (typeof prepareSampler !== "function")
    throw Error("Missing worker sampler");
  const { plan, cases, directory, slots } = request;
  if (!host.environment.qos) throw Error("Missing controller QoS observation");
  if (slots) await checkParticipants(request);
  const env = workerEnvironment();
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
          package: 1,
        };
    if (isProgramTrial(plan)) {
      assert.ok(!slots, "Program trials must be standalone");
      checkRequests(cases, request.requests, plan);
      return runProgramTrial(request, host, prepareSampler, header);
    }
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
    const files = await checkInstalled();
    const environment = {
      ...host.environment,
      resolvedModule: await binding(local, env),
    };
    const run = { t: "run", ...header, environment };
    if (slots && campaignRunBytes(plan, cases, run) > plan.rules.maxRunBytes)
      throw Error("Run exceeds size limit");
    if (slots) await mkdir(local.scratch);
    const runtimeIndex = await writeRuntimeIndex(
      join(local.scratch, slot.run + ".runtime.json"),
      files,
      local.runtimeEdges,
    );
    participants.push({
      run,
      environment,
      checkInstalled,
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
    });
  }
  await checkHarness(plan);
  for (const participant of participants)
    participant.writer = await createRun(directory, {
      plan,
      cases,
      run: participant.run,
    });
  const [first] = participants;
  if (slots) await runPairedSchedule(request, participants, host);
  else
    await runSchedule(
      first.writer,
      host,
      request,
      first.environment,
      first.launch,
    );
  for (const participant of participants) await participant.checkInstalled();
  return slots
    ? participants.map((p) => p.writer.prepare())
    : first.writer.prepare();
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

async function runProgramTrial(request, host, prepareSampler, header) {
  const { plan, cases, directory } = request;
  const [subject] = plan.packages;
  const environment = { ...host.environment };
  delete environment.clock;
  delete environment.sampler;
  // Selection reconstructs the standard envelope and deadline. Opening
  // the run binds the admitted Job, Node runtime, heap and QoS to that plan.
  const { heapMiB } = environment;
  await verifyTrial(request);
  const run = {
    t: "run",
    ...header,
    subject: comparisonIdentity(subject),
    environment,
  };
  const writer = await createRun(directory, { plan, cases, run });
  for (let idleRetries = 0; ; idleRetries++) {
    writer.beforeLaunch(1, 1);
    const payload = {
      caseId: comparisonIdentity(cases[0]),
      executionId: header.run,
      sampleId: String(idleRetries + 1),
      row: cases[0],
      qos: environment.qos,
      ...(plan.engine === "javascript" &&
        plan.protocol === "api-batch/1" && { nodeHeapMiB: heapMiB }),
      subject,
    };
    const batch = plan.protocol === "api-batch/1";
    const { launch, stream, check } = batch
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
    const timing =
      reading.reason === "launch" ? {} : { start, ms, idleRetries };
    await appendObservedWorker(
      writer,
      host,
      { t: "worker", n: 1, case: 1, round: 1, ...timing, ...reading },
      finish,
    );
    return writer.prepare();
  }
}

/** Finish all prechecks before observing a timed group. A refusal removes
 * just that participant. An instrument loss replaces the entire group. */
async function runPairedSchedule(
  { plan, cases, requests, share, assignment },
  participants,
  host,
) {
  const selected = new Set(assignment);
  const ready = new Map();
  for (const [i, row] of cases.entries()) {
    if (row.share !== share || !selected.has(row.n)) continue;
    const entries = new Map();
    ready.set(row.n, entries);
    for (const [position, participant] of participants.entries()) {
      if (row.control ? position > 1 : position === 0) continue;
      const slot = await precheck(participant, row, requests[i]);
      if (slot) entries.set(position, slot);
    }
  }
  let n = 0;
  const groups = pairedRounds(plan, cases, share, assignment);
  let group = groups.next();
  while (!group.done) {
    const { case: number, positions, round } = group.value;
    let lost = false;
    for (const position of positions) {
      const slot = ready.get(number).get(position);
      if (!slot) continue;
      if (await recordWorker(participants[position], host, slot, round, ++n))
        lost = true;
    }
    group = groups.next(lost);
  }
}

async function precheck({ writer, launch, environment }, row, input) {
  const slot = { row, input, lost: 0 };
  writer.beforeLaunch(row.n, 0);
  const { sample, failure } = await launch(slot, 0);
  const outcome = precheckOutcome(row.n, sample, failure, environment.qos);
  await writer.append(outcome);
  if (outcome.status === "loaded") return { ...slot, outcome };
}

async function recordWorker(
  { writer, launch, environment },
  host,
  slot,
  round,
  n,
) {
  writer.beforeLaunch(slot.row.n, round, n);
  const { sample, failure, start, finish, ms } = await launch(slot, round);
  const reading =
    failure ??
    workerReading(sample, slot.outcome, slot.row.metric, environment.qos);
  await appendObservedWorker(
    writer,
    host,
    { t: "worker", n, case: slot.row.n, round, start, ms, ...reading },
    finish,
  );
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
  let n = 0;
  for (let round = 1; round <= plan.rounds + 2; round++) {
    for (const slot of ready) {
      if (round > plan.rounds + Math.min(slot.lost, 2)) continue;
      if (await recordWorker(participant, host, slot, round, ++n)) slot.lost++;
    }
  }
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
  { row, input, outcome },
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
  const path = join(scratch, `worker-${row.n}-${round}.json`);
  await writeFile(path, JSON.stringify(payload), { flag: "wx" });
  await verifyInputs([input]);
  await checkHarness(request.plan);
  await checkInstalled();
  const sampleAttempt = prepareSampler({
    heapFlag: comparisonNodeHeapFlag(environment.heapMiB),
    path,
    // A package can ignore SIGTERM and keep the host lock past the deadline.
    options: { env, cwd: consumerDirectory, killSignal: "SIGKILL" },
  });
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
    sample = await launch();
  } catch (error) {
    ({ sample, failure } = onFailure(error));
  }
  const ms = performance.now() - before;
  const finish = Date.now();
  return { sample, failure, start, finish, ms };
}

// Keep the worker entry and real sampler together behind controller admission.
function prepareWorker({
  heapFlag,
  path,
  options,
  nodeArguments,
  digest,
  maxBuffer,
  batch,
}) {
  if (batch) return measureComparisonWorker.bind(null, batch);
  const command = {
    file: process.execPath,
    args: nodeArguments
      ? [...nodeArguments, heapFlag, parserWorker, path, digest]
      : [heapFlag, ...consumerEntryArgs(worker, path)],
    maxBuffer,
    options,
  };
  return measureComparisonWorker.bind(null, command);
}

// The launcher owns the request/result directory and waits for this controller.
if (
  process.argv[1] === controller &&
  process.argv[2] === "--protected-comparison" &&
  process.platform === "win32"
) {
  const path = process.argv[3];
  const {
    request: { grant, ...request },
    environment,
  } = JSON.parse(await readFile(path, "utf8"));
  try {
    await runInstalledSchedule(request, environment, grant, (result) =>
      writeFile(join(dirname(path), "result.json"), JSON.stringify(result), {
        flag: "wx",
      }),
    );
  } catch (error) {
    reportAppendFailure(error);
  }
}
