/** Measure a single installed subject. The command owns the host lock, recovery
 * and private scratch throughout this call, including any interrupted run. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isStrictDescendantPath } from "../../scripts/release-file-utils.mjs";
import { verifyInputs } from "./verify-inputs.mjs";
import { loadingInputs } from "./input-identity.mjs";
import { selectComparisonEnvelope } from "../owlapi-reference/comparison-envelopes.mjs";
import {
  comparisonNodeHeapFlag,
  runWindowsComparisonJob,
} from "../owlapi-reference/comparison-job.mjs";
import { measureComparisonWorker } from "../owlapi-reference/comparison-performance.mjs";
import { installedContentDigest } from "../owlapi-reference/comparison-subject.mjs";
import { measurementHost } from "./measurement-host.mjs";
import {
  commitPreparedRun,
  createRun,
  newRunId,
  planDigest,
  validateAppend,
} from "./records.mjs";
import { performanceHarnessIdentity } from "./plan.mjs";
import { reportAppendFailure, retryFailedAppend } from "./append-recovery.mjs";
import { workerEnvironment } from "./worker-environment.mjs";
import {
  measurementProgress,
  precheckFailure,
  precheckOutcome,
  workerFailure,
  workerReading,
} from "./worker-readings.mjs";

const controller = fileURLToPath(import.meta.url);
const worker = fileURLToPath(new URL("./worker.mjs", import.meta.url));

/** Resolve without importing package code in the controller. Check each worker against this binding. */
async function binding({ consumerDirectory, packageDirectory }) {
  const require = createRequire(join(consumerDirectory, "package.json"));
  let path;
  try {
    path = require.resolve("owlapi/apibinding");
  } catch (error) {
    if (
      ["MODULE_NOT_FOUND", "ERR_PACKAGE_PATH_NOT_EXPORTED"].includes(error.code)
    )
      return null;
    throw error;
  }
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

/** Run under one Job admission on Windows. The direct path is Linux-only.
 * Errors after opening a run leave its partial for the next recovery pass. */
export async function measureRun({
  plan,
  cases,
  requests,
  subject,
  directory,
  scratch,
  prompt,
}) {
  if (!["linux", "win32"].includes(process.platform))
    throw Error("Unsupported measurement host");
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
    run: newRunId(),
  });
  const envelope = await selectComparisonEnvelope(
    { envelopeName: request.plan.envelope },
    [],
  );
  try {
    return await runVerifiedController(request, subject, () =>
      process.platform === "win32"
        ? runWindowsComparisonJob(
            request,
            {
              ...envelope,
              measurementHostPath: join(scratch, "host-observations.jsonl"),
            },
            controller,
          )
        : runAdmitted(request, envelope),
    );
  } catch (error) {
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
  const harness = plan.harness;
  assert.equal(
    await subject.verify(),
    expected,
    "Installed content changed before measurement",
  );
  await checkHarness(harness);
  const prepared = await dispatch();
  assert.equal(
    await subject.verify(),
    expected,
    "Installed content changed after measurement",
  );
  await checkHarness(harness);
  await verifyInputs(requests);
  return commitPreparedRun(directory, owner, prepared);
}

async function checkHarness(expected) {
  assert.equal(
    await performanceHarnessIdentity(),
    expected,
    "Performance harness changed",
  );
}

/** Run all untimed outcomes first. Each attempt is flushed before starting the next,
 * with at most two end-of-schedule replacements per case for instrumentation losses. */
async function runAdmitted(request, envelope) {
  const { plan, cases, requests, directory, consumerDirectory, run } = request;
  const checkInstalled = async () =>
    assert.equal(
      await installedContentDigest(consumerDirectory),
      plan.packages[0].installed,
      "Installed content changed",
    );
  const host = await measurementHost(envelope);
  if (!host.environment.qos) throw Error("Missing controller QoS observation");
  const environment = {
    ...host.environment,
    resolvedModule: await binding(request),
  };
  await checkInstalled();
  await checkHarness(plan.harness);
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
  const env = workerEnvironment();
  const ready = [];
  for (const [i, row] of cases.entries()) {
    const input = requests[i];
    const slot = { row, input, lost: 0 };
    const { sample, failure } = await observe(
      request,
      slot,
      0,
      env,
      environment,
    );
    const outcome = precheckOutcome(row.n, sample, failure, environment.qos);
    await writer.append(outcome);
    if (outcome.status === "loaded") ready.push({ ...slot, outcome });
  }
  let n = 0;
  for (let round = 1; round <= plan.rounds + 2; round++) {
    for (const slot of ready) {
      if (round > plan.rounds + Math.min(slot.lost, 2)) continue;
      const { sample, failure, start, finish, ms } = await observe(
        request,
        slot,
        round,
        env,
        environment,
      );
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
          outside: null,
          ...reading,
        },
        finish,
      );
    }
  }
  await checkInstalled();
  return writer.prepare();
}

/** Attach activity to a finished worker before flushing its row. */
export async function appendObservedWorker(writer, host, row, finish) {
  let outside;
  try {
    outside = await host.outside(row.start, finish);
  } catch (pollError) {
    try {
      await writer.append({ ...row, outside: null });
    } catch (appendError) {
      // Preserve the append frame for retry and both diagnostics across the Job.
      appendError.cause =
        appendError.cause === undefined
          ? pollError
          : new AggregateError([appendError.cause, pollError]);
      appendError.message += " (host activity: " + pollError.message + ")";
      throw appendError;
    }
    throw pollError;
  }
  await writer.append({ ...row, outside });
}

/** One launch and one observation window. Exclude input verification and writing
 * request files from process duration. The comparison harness uses a 120 s deadline. */
async function observe(
  request,
  { row, input, outcome },
  round,
  env,
  environment,
) {
  const { consumerDirectory, packageDirectory, scratch, run } = request;
  const untimed = round === 0;
  const payload = {
    ...input,
    caseId: String(row.n),
    executionId: run,
    sampleId: String(round),
    runtimeEdges: request.runtimeEdges,
    consumerDirectory,
    packageDirectory,
    metric: row.metric,
    retainProgress: true,
    untimed,
  };
  const path = join(scratch, `worker-${row.n}-${round}.json`);
  await writeFile(path, JSON.stringify(payload), { flag: "wx" });
  await verifyInputs([input]);
  await checkHarness(request.plan.harness);
  const command = {
    file: process.execPath,
    args: [comparisonNodeHeapFlag(environment.heapMiB), worker, path],
    options: { env, cwd: consumerDirectory },
  };
  const start = Date.now();
  const before = performance.now();
  let sample, failure;
  try {
    sample = await measureComparisonWorker(
      command,
      payload,
      untimed ? "warm" : "cold",
      120_000,
      measurementProgress(payload, environment.resolvedModule),
    );
  } catch (error) {
    if (untimed) ({ sample, failure } = precheckFailure(error));
    else failure = workerFailure(error, outcome, row.metric, environment.qos);
  }
  const ms = performance.now() - before;
  const finish = Date.now();
  if (
    sample &&
    ((sample.status === "completed" && sample.module === null) ||
      (sample.module !== null && sample.module !== environment.resolvedModule))
  )
    throw Error("Worker module changed");
  return { sample, failure, start, finish, ms };
}

// The launcher owns the request/result directory and waits for this controller.
if (
  process.argv[1] === controller &&
  process.argv[2] === "--protected-comparison" &&
  process.platform === "win32"
) {
  const path = process.argv[3];
  const { request, environment } = JSON.parse(await readFile(path, "utf8"));
  checkRequests(request.cases, request.requests);
  try {
    const result = await runAdmitted(request, environment);
    await writeFile(
      join(dirname(path), "result.json"),
      JSON.stringify(result),
      {
        flag: "wx",
      },
    );
  } catch (error) {
    reportAppendFailure(error);
  }
}
