/** One admitted standalone diagnostic. Only the controller owns the clock,
 * launcher, private evidence directory and final publication. */
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { canonicalJson } from "../../scripts/canonical-json.mjs";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";
import { batchBinding } from "./batch-progress.mjs";
import { profileObservation } from "./profile-observation.mjs";
import { createRun, profileTrace, verifyProfileTrace } from "./records.mjs";

// A compact report and its native attachments form ONE private trace. Bind
// their exact bytes by role, without copying binary evidence into JSONL.
function manifest(method, heap, files) {
  const names = ["report"];
  if (method === "jfr-method-trace") names.push("jfr");
  if (method === "v8-stages") names.push("stages", "control");
  if (heap) names.push("heap");
  if (!isDeepStrictEqual(Object.keys(files).sort(), names.sort()))
    throw Error("Unexpected private profile attachments");
  const parts = names.map((role) => {
    const bytes = files[role];
    if (!Buffer.isBuffer(bytes) || !bytes.length)
      throw Error("Missing private profile attachment");
    return { role, bytes: bytes.length, sha256: sha256(bytes) };
  });
  return Buffer.from(canonicalJson({ format: "profile-trace/1", parts }));
}

// Also used by the owner after reopening retained originals. The worker must
// come from the validated run. Never trust a sidecar to specify its own role.
export function verifyProfileFiles(worker, files, heap = false) {
  const method = worker.phases[0].trace.purpose;
  verifyProfileTrace(worker, manifest(method, heap, files));
}

function consumption(binding) {
  return { status: "failed", reason: "consumption", binding, phases: [] };
}

function completed(definition, binding, files, admitted) {
  const phase = profileObservation(
    definition,
    binding,
    files.report,
    admitted,
    files,
  );
  const { trace, ...observation } = phase;
  const bytes = manifest(definition.method, admitted.heap, files);
  // Replace the single-report receipt with the complete private trace receipt.
  assert.equal(trace.sha256, sha256(files.report));
  phase.trace = profileTrace(binding, observation, definition.method, bytes);
  return { status: "completed", binding, phases: [phase] };
}

function launchFailure(error) {
  // Unknown controller errors, including drain loss, leave a recoverable
  // partial. Without authenticated readiness there are no bound samples.
  if (typeof error?.workerStarted !== "boolean") throw error;
  const reason = !error.workerStarted
    ? "launch"
    : error.code === "ABORT_ERR"
      ? "timeout"
      : "exit";
  return { sample: { status: "refused", reason } };
}

/**
 * Called inside the guarded Job with the runner's standaloneRun header and
 * observeWindow. verify rechecks subject, producer, pins and private inputs.
 * launch invokes the verified profileLoad (compact, undecorated report) or
 * WebVOWL worker (original stdout), with bounded files and a checked binding.
 * retain must reopen the originals and return the resulting buffers by role.
 * No new worker, retries or fallback on missing evidence.
 */
export async function runProfileTrial(
  { plan, cases, run, directory },
  host,
  { observeWindow, appendObservedWorker, launch, verify, retain, admitted },
) {
  assert.equal(plan.protocol, "load-profile/1");
  assert.equal(plan.mode, "standalone");
  assert.equal(plan.schema, 3);
  assert.equal(cases.length, 1);
  assert.ok(host.environment.qos);
  assert.equal(run.environment.qos, host.environment.qos);
  assert.equal(typeof admitted.heap, "boolean");
  for (const fn of [
    observeWindow,
    appendObservedWorker,
    launch,
    verify,
    retain,
  ])
    assert.equal(typeof fn, "function");
  const [row] = cases;
  const [subject] = plan.packages;
  const { definition } = row;
  if (definition.method.startsWith("webvowl-")) {
    assert.equal(
      admitted.owlapi,
      subject.source === "signed-source" ? "SOURCE" : subject.version,
    );
    assert.equal(admitted.applicationSha256, definition.applicationSha256);
  }
  const binding = batchBinding({
    executionId: run.run,
    row,
    subject,
    nodeHeapMiB: run.environment.heapMiB,
  });
  assert.notEqual(await verify(), false, "Profile admission refused");
  const writer = await createRun(directory, { plan, cases, run });
  writer.beforeLaunch(1, 1);
  const { start, ms, finish, sample } = await observeWindow(
    launch,
    launchFailure,
  );
  assert.notEqual(await verify(), false, "Profile admission refused");
  let reading;
  if (
    sample?.status === "refused" &&
    ["launch", "binding", "timeout", "exit"].includes(sample.reason)
  ) {
    reading = { status: "refused", reason: sample.reason };
  } else if (!isDeepStrictEqual(sample?.binding, binding)) {
    reading = { status: "refused", reason: "binding" };
  } else if (
    sample.status === "failed" &&
    ["operation", "consumption", "timeout", "exit"].includes(sample.reason)
  ) {
    reading = { status: "failed", binding, reason: sample.reason, phases: [] };
  } else {
    try {
      assert.equal(sample.status, "completed");
      reading = completed(definition, binding, sample.files, admitted);
    } catch {
      reading = consumption(binding);
    }
    if (reading.status === "completed") {
      const reopened = await retain(
        structuredClone(reading.phases[0].trace),
        sample.files,
      );
      verifyProfileFiles(reading, reopened, admitted.heap);
      if (ms > definition.timeoutMs)
        reading = { status: "failed", binding, reason: "timeout", phases: [] };
    }
  }
  const timing =
    reading.reason === "launch" ? {} : { start, ms, idleRetries: 0 };
  await appendObservedWorker(
    writer,
    host,
    { t: "worker", n: 1, case: 1, round: 1, ...timing, ...reading },
    finish,
  );
  return writer.prepare();
}
