/** Internal isolated load adapter. The protected comparison owner reconstructs
 * the admission on both sides of the Job and keeps native originals private. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { withComparisonController } from "../../scripts/comparison-host-lock.mjs";
import { jsonEquals } from "../../scripts/canonical-json.mjs";
import {
  comparisonIdentity,
  publishComparisonFile,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { reopenLoadJvms } from "../owlapi-reference/comparison-java-handoff.mjs";
import { measurementRoster } from "../owlapi-reference/comparison-job.mjs";
import { observeLoadWorkers } from "../owlapi-reference/comparison-measurement.mjs";
import {
  blockDirectory,
  blockOriginals,
  checkLaunchReceipts,
  fingerprint,
  participants,
  physical,
} from "./block-owner.mjs";
import {
  privateIsolatedReceipt,
  restoreIsolatedDiagnostics,
} from "./block-receipts.mjs";
import { checkHarness } from "./plan.mjs";
import { measurementHost } from "./measurement-host.mjs";
import {
  commitPreparedRun,
  createRun,
  readRun,
  isolatedDispatch,
  isolatedWorker,
  planDigest,
  verifyIsolatedRun,
  verifyPreparedRun,
} from "./records.mjs";
import { dispatchMeasurement, requireMeasurementHost } from "./runner.mjs";
import { verifyInputs } from "./verify-inputs.mjs";

// Retain the wire order used by planDigest. Reject lossy conversions.
function copyJson(value) {
  const copy = JSON.parse(JSON.stringify(value));
  assert.ok(jsonEquals(value, copy));
  return copy;
}

// No campaign or pair. Run IDs and subjects are in the declared engine order.
// The admission digest in every case is supplied by the comparison owner.
function schedule(input) {
  const {
    method,
    policy,
    participants,
    cases,
    start,
    isolatedLoad,
    environment,
    directory,
    output,
  } = copyJson(input);
  assert.ok(isAbsolute(directory) && isAbsolute(output));
  assert.equal(start.platform, "win32");
  assert.equal(start.protectedJob, true);
  assert.equal(start.measurementScope, "manager-load");
  assert.equal(start.sourceTiming, null);
  assert.ok(
    !Object.hasOwn(start, "balancedSha256") &&
      !Object.hasOwn(start, "pilotTimingEligible"),
  );
  assert.deepEqual(start.isolatedLoad, isolatedLoad);
  const { comparisonMemory } = start;
  assert.equal(comparisonMemory.protocol, "isolated");
  assert.deepEqual(start.envelope, comparisonMemory.envelope);
  assert.deepEqual(start.requestedMemory, {
    jobMiB: comparisonMemory.limits.windowsJobMiB,
    nodeHeapMiB: comparisonMemory.limits.nodeHeapMiB,
    javaHeapMiB: comparisonMemory.limits.javaHeapMiB,
  });
  assert.equal(environment.platform, start.platform);
  assert.equal(environment.jobMiB, start.requestedMemory.jobMiB);
  assert.equal(environment.heapMiB, start.requestedMemory.nodeHeapMiB);
  assert.ok(environment.qos);
  assert.ok(participants.length > 0);
  assert.deepEqual(
    participants.map((p) => p.engine),
    isolatedLoad.engines,
  );
  assert.equal(
    new Set(participants.map((p) => p.run)).size,
    participants.length,
  );
  const sampling = {
    isolatedLoad,
    performanceProtocol: start.requestedProtocol,
  };
  const launch = comparisonIdentity(start);
  const turns = [];
  const headers = participants.map(({ engine, identity, run }) => {
    const plan = {
      t: "plan",
      schema: 3,
      envelope: comparisonMemory.envelopeName ?? "comparisonJob",
      comparisonMemory,
      mode: "standalone",
      engine: engine === "java" ? "java" : "javascript",
      protocol: "isolated-load/1",
      packages: [identity],
      code: method.code,
      harness: method.harness,
      shares: 1,
      rules: policy.rules,
      revision: policy.revision,
      controls: policy.controls,
      ...sampling,
    };
    const digest = planDigest(plan, cases);
    for (const turn of isolatedDispatch(plan, cases)) turns.push(turn);
    const host = { ...environment };
    delete host.sampler;
    delete host.clock;
    if (engine === "java") {
      delete host.runtime;
      delete host.compileCache;
      host.heapMiB = start.requestedMemory.javaHeapMiB;
    }
    return {
      plan,
      cases,
      run: {
        t: "run",
        run,
        plan: digest,
        launch,
        environment: host,
        subject: comparisonIdentity(identity),
        share: 1,
        package: 1,
        attempt: 1,
        follows: null,
        campaign: null,
        control: false,
      },
    };
  });
  assert.deepEqual(start.roster, measurementRoster(cases, sampling));
  turns.sort((a, b) => a.n - b.n);
  assert.equal(turns.length, start.roster.length);
  for (const [i, turn] of turns.entries()) {
    assert.equal(turn.n, i + 1);
    const { caseId, sampleId } = turn.slot;
    assert.deepEqual(start.roster[i], { caseId, sampleId });
  }
  return { headers, turns, sampling, directory, output, cases, start };
}

async function profiles(output, slot, sample, isolatedLoad, sealed = false) {
  if (!isolatedLoad.allocationProfile || sample.status !== "completed")
    return [];
  const pins = [];
  for (const suffix of ["-load.heapprofile", ".heapprofile"]) {
    const name = slot.sampleId + suffix;
    const path = join(output, slot.caseId, name);
    const info = await lstat(path);
    assert.equal(await realpath(path), path);
    assert.ok(info.isFile() && info.nlink === 1 && info.size > 0);
    const hash = createHash("sha256");
    let byteLength = 0;
    for await (const chunk of createReadStream(path)) {
      byteLength += chunk.length;
      assert.ok(byteLength <= info.size);
      hash.update(chunk);
    }
    assert.equal(byteLength, info.size);
    pins.push({ name, byteLength, sha256: hash.digest("hex") });
  }
  if (!sealed) assert.deepEqual(pins[0], sample.allocationProfile);
  return pins;
}

function checkWindow(sample, previous) {
  const { startedAtMs, finishedAtMs } = sample.workerWindow;
  assert.ok(startedAtMs >= previous, "Overlapping isolated workers");
  return finishedAtMs;
}

/** Serial global positions, independent standalone files. No worker is
 * reused. An exception leaves the flushed prefixes for locked recovery. */
export async function runIsolatedProtocol(input, { verify, sample }) {
  const { headers, turns, sampling, directory, output, cases } =
    schedule(input);
  assert.notEqual(await verify(), false, "Isolated admission refused");
  const writers = new Map();
  for (const header of headers) {
    const engine = header.plan.engine === "java" ? "java" : "js";
    writers.set(engine, { header, writer: await createRun(directory, header) });
  }
  let index = 0;
  let previous = 0;
  for (const entry of cases) {
    await observeLoadWorkers(entry.caseId, sampling, async (slot) => {
      const turn = turns[index];
      assert.equal(turn.case, entry.n);
      assert.deepEqual(slot, turn.slot);
      const { header, writer } = writers.get(slot.engine);
      writer.beforeLaunch(entry.n, undefined, turn.n);
      let jvm;
      const result = copyJson(
        await sample(entry.n, copyJson(slot), (value) => {
          jvm = structuredClone(value);
        }),
      );
      previous = checkWindow(result, previous);
      const pins = await profiles(output, slot, result, sampling.isolatedLoad);
      await writer.append(isolatedWorker(header, turn.n, result, pins, jvm));
      index++;
      return result;
    });
  }
  assert.equal(index, turns.length);
  assert.notEqual(await verify(), false, "Isolated admission refused");
  return Array.from(writers.values(), ({ writer }) => writer.prepare());
}

/** The grant is consumed inside the existing Windows Job. admit must check
 * the frozen invocation, installed subjects, requests and native admission. */
export async function runIsolatedController(
  environment,
  grant,
  publish,
  admit,
  publicLoadSampler,
) {
  requireMeasurementHost();
  return withComparisonController(grant, async () => {
    const host = await measurementHost(environment);
    const { input, requests, java, verify, retain, retainJava, options } =
      await admit(host);
    const { cases, output, start, isolatedLoad } = input;
    assert.deepEqual(input.environment, host.environment);
    assert.equal(requests.length, cases.length);
    assert.deepEqual(options.isolatedLoad, isolatedLoad);
    assert.deepEqual(options.performanceProtocol, start.requestedProtocol);
    assert.deepEqual(options.measurement, start);
    assert.deepEqual(options.comparisonMemory, start.comparisonMemory);
    assert.deepEqual(options.envelope ?? null, start.envelope);
    assert.equal(
      options.javaCollector,
      start.comparisonMemory.limits.javaCollector ?? undefined,
    );
    assert.equal(
      options.javaInitialHeapMiB,
      start.comparisonMemory.limits.javaInitialHeapMiB ?? undefined,
    );
    assert.ok(
      !options.balanced && !options.sourceTiming && !options.javaLoadSeries,
    );
    assert.equal(options.nodeHeapMiB, start.requestedMemory.nodeHeapMiB);
    assert.equal(options.memoryBudgetMiB, start.requestedMemory.jobMiB);
    if (isolatedLoad.engines.includes("java"))
      assert.equal(
        options.javaHeapMiB ?? null,
        start.requestedMemory.javaHeapMiB,
      );
    const samplers = requests.map(({ jsRequest, nativeRequest }, i) => {
      const { caseId, executionId } = cases[i];
      assert.equal(jsRequest.caseId, caseId);
      assert.equal(jsRequest.executionId, executionId);
      assert.equal(jsRequest.sourceTransport, isolatedLoad.sourceTransport);
      if (isolatedLoad.engines.includes("java")) {
        assert.equal(nativeRequest.caseId, caseId);
        assert.equal(nativeRequest.executionId, executionId);
        assert.deepEqual(nativeRequest.document, jsRequest.document);
        assert.deepEqual(nativeRequest.imports, jsRequest.imports);
      }
      return publicLoadSampler({
        directory: join(output, caseId),
        environment: options,
        java,
        jsRequest,
        nativeRequest,
        block: true,
      });
    });
    const prepared = await runIsolatedProtocol(input, {
      async verify() {
        await checkHarness(input.method);
        assert.notEqual(await verify(), false, "Isolated admission refused");
        await verifyInputs(requests.map(({ jsRequest }) => jsRequest));
      },
      async sample(n, slot, setJvm) {
        const sample = await samplers[n - 1](slot, (pin, settings) => {
          retainJava(pin);
          setJvm(settings);
        });
        await retain(copyJson(sample));
        return sample;
      },
    });
    await publish({ prepared, qos: host.environment.qos });
  });
}

function collectVerified(samples, record, header, originals) {
  const verified = verifyIsolatedRun(record, header, originals);
  for (const [i, { n }] of record.workers.entries())
    samples[n - 1] = verified[i];
}

/** Only after grant drain and owner-side reconstruction. Recheck all
 * attachment bytes and worker windows before publishing even one run. */
export async function publishIsolated(input, samples, prepared, onVerified) {
  const { headers, directory, originals } = await isolatedOriginals(
    input,
    samples,
  );
  prepared = copyJson(prepared);
  assert.equal(prepared.length, headers.length);
  const verified = [];
  for (const [i, header] of headers.entries()) {
    const record = verifyPreparedRun(directory, header.run, prepared[i]);
    collectVerified(verified, record, header, originals[i]);
  }
  const receipts = samples.map(privateIsolatedReceipt);
  for (const [i, sample] of samples.entries()) {
    restoreIsolatedDiagnostics(verified[i], receipts[i]);
    assert.ok(jsonEquals(verified[i], sample), "Lossy isolated receipt");
  }
  await onVerified?.(verified, receipts);
  return headers.map(({ run }, i) =>
    commitPreparedRun(directory, run, prepared[i]),
  );
}

async function isolatedOriginals(input, samples, receipts) {
  const { headers, turns, output, sampling, directory } = schedule(input);
  samples = copyJson(samples);
  assert.equal(samples.length, turns.length);
  if (receipts !== undefined)
    assert.ok(Array.isArray(receipts) && receipts.length === turns.length);
  const settings = await reopenLoadJvms(
    output,
    turns,
    samples,
    input.start.comparisonMemory,
    input.javaEvidence,
  );
  const originals = new Map(
    sampling.isolatedLoad.engines.map((engine) => [engine, []]),
  );
  let previous = 0;
  for (const [i, { slot }] of turns.entries()) {
    const sample = samples[i];
    previous = checkWindow(sample, previous);
    const verifiedProfiles = await profiles(
      output,
      slot,
      sample,
      sampling.isolatedLoad,
      receipts !== undefined,
    );
    originals.get(slot.engine).push({
      ...(receipts === undefined ? { sample } : { receipt: receipts[i] }),
      verifiedProfiles,
      jvm: settings[i],
    });
  }
  return { headers, directory, originals: [...originals.values()] };
}

/** Called under withComparisonHostLock. Reopen reconstructs the original
 * attempt, requests and host telemetry independently of the Job result.
 * Only process QoS is observed exclusively inside the Job. */
export async function measureIsolated({
  lockPath,
  dispatch,
  recovery,
  settle,
  reopen,
  blockLaunchReceipt,
  report,
  retain,
}) {
  requireMeasurementHost();
  return dispatchMeasurement({
    lockPath,
    dispatch,
    settle,
    recovery,
    async finish({ prepared, qos }) {
      const { input, attempt, samples } = copyJson(await reopen());
      assert.ok(!Object.hasOwn(input.environment, "qos"));
      input.environment.qos = qos;
      await checkHarness(input.method);
      const { output, start } = input;
      await checkLaunchReceipts(
        output,
        { start, attempt },
        samples,
        blockLaunchReceipt,
      );
      return publishIsolated(
        input,
        samples,
        prepared,
        async (verified, receipts) => {
          report(verified, input, attempt);
          if (retain) await retain({ input, attempt, receipts }, prepared);
        },
      );
    },
  });
}

const privateName = "isolated-private.json";
// Mapped successes now retain actual closure identities for either engine.
const privateVersion = 4;

async function evidence(output, runs, input) {
  const { start, cases } = input;
  const originals = await blockOriginals(output, cases, start.roster, true);
  const hashes = [];
  for (const name of [
    "attempt.json",
    "measurement-start.json",
    "measurement-host.json",
    "host-observations.jsonl",
  ])
    hashes.push(await fingerprint(join(output, name)));
  assert.deepEqual(
    runs.map(({ run }) => run),
    start.runs,
  );
  return { originals, hashes, runs };
}

// Bind the drained originals and the exact sealed siblings. Preserve input
// field order for planDigest. Never retain the Job grant or npm settings.
export async function retainIsolated(output, prepared, retained) {
  const runs = prepared.map(({ run, end, sha256 }) => ({
    run,
    end: end.sha256,
    file: sha256,
  }));
  const bytes = JSON.stringify({
    version: privateVersion,
    input: retained.input,
    attempt: retained.attempt,
    receipts: retained.receipts,
    evidence: await evidence(output, runs, retained.input),
  });
  const { sha256: pin } = await publishComparisonFile(
    output,
    privateName,
    bytes,
  );
  return pin;
}

/** Historical local verification against an independently retained pin.
 * No acquisition, helper compilation, host access or current eligibility. */
export async function reopenIsolated(output, paths, pin, receipt) {
  assert.match(pin, /^[a-f0-9]{64}$/u);
  output = blockDirectory(output);
  await physical(output, true);
  const path = join(output, privateName);
  await physical(path);
  const bytes = await readFile(path);
  assert.equal(sha256(bytes), pin, "Changed isolated private evidence");
  const malformed = path + ": Malformed isolated private evidence";
  let saved;
  try {
    saved = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw Error(malformed);
  }
  const version = saved?.version;
  if (!Number.isSafeInteger(version)) throw Error(malformed);
  if (version !== privateVersion)
    throw Error(
      path +
        ": Unsupported isolated private evidence version " +
        version +
        ". Reopen with the reader at the recorded revision.",
    );
  const { input, attempt, receipts } = saved;
  if (
    !Array.isArray(receipts) ||
    !jsonEquals(Object.keys(saved).sort(), [
      "attempt",
      "evidence",
      "input",
      "receipts",
      "version",
    ])
  )
    throw Error(malformed);
  assert.deepEqual(
    attempt,
    JSON.parse(await readFile(join(output, "attempt.json"), "utf8")),
    "Changed isolated attempt",
  );
  assert.deepEqual(
    await evidence(output, await participants(paths), input),
    saved.evidence,
  );
  const records = [];
  const sealed = [];
  for (const path of paths) {
    const record = await readRun(path);
    records.push(record);
    for (const { n, observation } of record.workers)
      sealed[n - 1] = observation.sample;
  }
  const { headers, originals } = await isolatedOriginals(
    { ...input, output },
    sealed,
    receipts,
  );
  assert.equal(paths.length, headers.length);
  const samples = [];
  for (const [i, header] of headers.entries())
    collectVerified(samples, records[i], header, originals[i]);
  await checkLaunchReceipts(
    output,
    { start: input.start, attempt },
    samples,
    receipt,
  );
  return { input, attempt, samples };
}
