/** Measure a single installed subject. The command owns the host lock, recovery
 * and private scratch throughout this call, including any interrupted run. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, realpath, writeFile } from "node:fs/promises";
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
  commitPreparedRun,
  createRun,
  newRunId,
  planDigest,
  validateAppend,
} from "./records.mjs";
import { checkHarness } from "./plan.mjs";
import { reportAppendFailure, retryFailedAppend } from "./append-recovery.mjs";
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

// Check the full selection before admission and again across the Windows Job handoff.
function checkRequests(cases, requests) {
  for (const [
    i,
    { input, profile, parsingMode, sourceTransport, loaderOptions },
  ] of cases.entries())
    assert.deepEqual(
      loadingInputs(requests[i]),
      { input, profile, parsingMode, sourceTransport, loaderOptions },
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
  checkRequests(cases, requests);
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
    const partial = join(directory, request.run + ".partial.jsonl");
    await retryFailedAppend(error, {
      directory,
      run: request.run,
      maxRunBytes: request.plan.rules.maxRunBytes,
      validate: validateAppend,
      prompt,
    });
    if (existsSync(partial)) error.partial = partial;
    throw error;
  }
}

/** The owner verifies the installed graph on both sides of the controller handoff. */
export async function runVerifiedController(
  { plan, cases, directory, run, requests },
  subject,
  dispatch,
) {
  const owner = { run, plan: planDigest(plan, cases) };
  const expected = plan.packages[0].installed;
  const method = { harness: plan.harness, code: plan.code };
  assert.equal(
    await subject.verify(),
    expected,
    "Installed content changed before measurement",
  );
  await checkHarness(method);
  let prepared;
  try {
    prepared = await dispatch();
  } catch (error) {
    if (error instanceof ControllerDrainError) throw error;
    // A killed controller or truncated Job diagnostic may never report its filename.
    const opening = join(directory, run + ".opening");
    if (existsSync(opening)) error.opening = opening;
    throw error;
  }
  assert.equal(
    await subject.verify(),
    expected,
    "Installed content changed after measurement",
  );
  await verifyInputs(requests);
  await checkHarness(method);
  return commitPreparedRun(directory, owner, prepared);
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
    checkRequests(request.cases, request.requests);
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
  const { plan, cases, directory, consumerDirectory, run } = request;
  const checkInstalled = async () => {
    const files = await verifiedRuntimeFiles(
      consumerDirectory,
      request.controlDigest,
    );
    assert.equal(
      comparisonIdentity(files),
      plan.packages[0].installed,
      "Installed content changed",
    );
    return files;
  };
  if (!host.environment.qos) throw Error("Missing controller QoS observation");
  const files = await checkInstalled();
  const env = workerEnvironment();
  const environment = {
    ...host.environment,
    resolvedModule: await binding(request, env),
  };
  const runtimeIndex = await writeRuntimeIndex(
    join(request.scratch, run + ".runtime.json"),
    files,
    request.runtimeEdges,
  );
  await checkHarness(plan);
  const writer = await createRun(directory, {
    plan,
    cases,
    run: {
      t: "run",
      run,
      campaign: null,
      follows: null,
      share: 1,
      attempt: 1,
      control: false,
      package: 1,
      environment,
    },
  });
  await runSchedule(writer, host, request, environment, (slot, round) =>
    observe(
      request,
      slot,
      round,
      env,
      environment,
      checkInstalled,
      runtimeIndex,
      prepareSampler,
    ),
  );
  await checkInstalled();
  return writer.prepare();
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
  const ready = [];
  for (const [i, row] of cases.entries()) {
    const input = requests[i];
    const slot = { row, input, lost: 0 };
    writer.beforeLaunch(row.n, 0);
    const { sample, failure } = await launch(slot, 0);
    const outcome = precheckOutcome(row.n, sample, failure, environment.qos);
    await writer.append(outcome);
    if (outcome.status === "loaded") ready.push({ ...slot, outcome });
  }
  let n = 0;
  for (let round = 1; round <= plan.rounds + 2; round++) {
    for (const slot of ready) {
      if (round > plan.rounds + Math.min(slot.lost, 2)) continue;
      writer.beforeLaunch(slot.row.n, round);
      const { sample, failure, start, finish, ms } = await launch(slot, round);
      const reading =
        failure ??
        workerReading(sample, slot.outcome, slot.row.metric, environment.qos);
      if (reading.status === "lost") slot.lost++;
      await appendObservedWorker(
        writer,
        host,
        {
          t: "worker",
          n: ++n,
          case: slot.row.n,
          round,
          start,
          ms,
          ...reading,
        },
        finish,
      );
    }
  }
}

/** Flush the verified worker before the host may block waiting for the next interval. */
export async function appendObservedWorker(writer, host, row, finish) {
  const { n, start } = row;
  await writer.append(row);
  const outside = await host.outside(start, finish);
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
  const start = Date.now();
  const before = performance.now();
  let sample, failure;
  try {
    sample = await sampleAttempt(
      payload,
      untimed ? "warm" : "cold",
      120_000,
      stream,
    );
  } catch (error) {
    if (untimed) ({ sample, failure } = precheckFailure(error));
    else failure = workerFailure(error, outcome, row.metric, environment.qos);
  }
  const ms = performance.now() - before;
  const finish = Date.now();
  return { sample, failure, start, finish, ms };
}

// Keep the worker entry and real sampler together behind controller admission.
function prepareWorker({ heapFlag, path, options }) {
  const command = {
    file: process.execPath,
    args: [heapFlag, ...consumerEntryArgs(worker, path)],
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
