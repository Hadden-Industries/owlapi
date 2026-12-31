/** Isolated checkout parser trial. No load or working-set checkpoints. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { comparisonNodeHeapFlag } from "../owlapi-reference/comparison-job.mjs";
import { performanceWorkerReporter } from "../owlapi-reference/comparison-performance.mjs";
import {
  cacheDisabled,
  disableCompileCache,
  installOfflineClients,
} from "./worker-guards.mjs";
import {
  parserContract,
  parserInputPins,
  parserMeasurement,
  parserProgramCase,
} from "./parser-contract.mjs";
import { observeProcessQos } from "./process-qos.mjs";
import { restrictWorkerEnvironment } from "./worker-environment.mjs";

const bindingFor = ({ executionId, subject, row }) => ({
  run: executionId,
  subject: comparisonIdentity(subject),
  program: comparisonIdentity(row),
  node: subject.node,
  packageLockSha256: subject.packageLockSha256,
  gc: subject.nodeArguments.includes("--expose-gc"),
  nodeHeapMiB: subject.memory.nodeHeapMiB,
});

function attributes({ shape, chunkSize, inputBytes }) {
  return {
    ...(shape === undefined ? {} : { shape }),
    ...(chunkSize === undefined ? {} : { chunkSize }),
    ...(inputBytes === undefined ? {} : { inputBytes }),
  };
}

// Validate the message before extending the retained prefix. A malformed
// observation must never invalidate the last good sample on worker exit.
function readSample(observation, expected, phase, index, contract, subject) {
  const { measurement, consumed } = observation;
  const { count } = consumed;
  assert.deepEqual(observation, {
    ...attributes(expected),
    id: expected.id,
    phase,
    index,
    measurement,
    consumed: { unit: expected.unit, count },
  });
  const sample = parserMeasurement(
    measurement,
    count,
    expected,
    contract.sampling,
    subject,
  );
  assert.deepEqual(measurement, sample);
  return { ...sample, consumed: count };
}

export function parserProgress(payload) {
  const { input, flags, warmups, measuredRuns } = payload.row.definition;
  const contract = parserContract(input, flags);
  const { firstUse, proofs } = contract;
  const schedule = firstUse ? [firstUse, ...contract.phases] : contract.phases;
  const phases = [];
  const verified = [];
  let binding;
  let index = 0;
  let divergent = false;
  let elapsed = 0;
  function evidence() {
    return { binding, phases, ...(proofs.length ? { proofs: verified } : {}) };
  }
  function failed(reason) {
    if (!binding) return { status: "refused", reason };
    return { status: "failed", ...evidence(), reason };
  }
  return {
    failed,
    accept(message) {
      if (message.kind === "sample" && !binding) {
        assert.equal(message.status, "refused");
        assert.ok(["idle", "binding"].includes(message.reason));
        return failed(message.reason);
      }
      if (!binding) {
        assert.equal(message.kind, "ready");
        assert.deepEqual(
          message.binding,
          bindingFor(payload),
          "Unexpected parser binding",
        );
        binding = message.binding;
        return;
      }
      if (message.kind === "sample") {
        if (message.status === "failed") {
          assert.ok(["operation", "consumption"].includes(message.reason));
          return failed(message.reason);
        }
        assert.equal(message.status, "completed");
        assert.ok(
          !divergent && index === schedule.length,
          "Incomplete parser program",
        );
        return { status: "completed", ...evidence() };
      }
      if (message.kind === "proof") {
        assert.ok(index === 1 && verified.length < proofs.length);
        assert.deepEqual(message.proof, proofs[verified.length]);
        verified.push(proofs[verified.length]);
        return;
      }
      assert.equal(message.kind, "observation");
      assert.ok(!divergent && index < schedule.length);
      const expected = schedule[index];
      const cold = expected === firstUse;
      if (!cold) assert.equal(verified.length, proofs.length);
      const samples = phases[index]?.samples ?? [];
      const offset = samples.length - warmups;
      const sample = readSample(
        message.observation,
        expected,
        cold ? "first-use" : offset < 0 ? "warmup" : "measured",
        cold || offset < 0 ? samples.length : offset,
        contract,
        payload.subject,
      );
      assert.ok(elapsed + sample.wallMs <= payload.subject.timeoutMs);
      elapsed += sample.wallMs;
      if (!samples.length)
        phases.push({
          id: cold ? "first-use" : expected.id,
          unit: expected.unit,
          samples,
        });
      samples.push(sample);
      if (cold || offset + 1 === measuredRuns) {
        if (contract.sampling === "observed-heap")
          divergent = samples
            .slice(warmups)
            .some((row) => row.outputQuads !== sample.outputQuads);
        index++;
      }
    },
  };
}

function checkWorkloads(workloads, phases) {
  assert.equal(workloads.length, phases.length);
  for (const [index, workload] of workloads.entries()) {
    const expected = phases[index];
    assert.equal(workload.id, expected.id);
    assert.equal(workload.unit, expected.unit);
    assert.equal(typeof workload.operation, "function");
    assert.deepEqual(attributes(workload), attributes(expected));
  }
}

// The optional controls are prepared after first use. Check generated bytes
// before reporting any proof and again before allowing a large timed operation.
export function bindParserSetup(setup, contract, pins, reportProof) {
  const { sampling, generator, firstUse, phases, proofs, preparedInputKeys } =
    contract;
  assert.equal(setup.sampling, sampling);
  if (contract.shape === "translation") {
    assert.equal(setup.protocol.fixtureGenerator, generator);
    assert.equal(
      setup.protocol.heapSamplingIntervalQuads,
      contract.intervalQuads,
    );
    assert.equal(
      contract.intervalQuads
        ? setup.protocol.ontologyConstructionIncluded
        : setup.protocol.datasetConstructionIncluded,
      false,
    );
  } else if (firstUse) {
    const [cold, large] = contract.inputs;
    assert.equal(setup.fixture.bytes, large.bytes);
    assert.equal(setup.fixture.count, large.count);
    if (contract.shape === "rdf")
      assert.equal(setup.fixture.generator, generator);
    checkWorkloads([setup.firstUse], [{ ...firstUse, inputBytes: cold.bytes }]);
    assert.equal(setup.firstUse.path, firstUse.path);
  } else assert.equal(setup.protocol.generator, generator);
  if (!firstUse) assert.equal(setup.firstUse, undefined);
  const prepare = setup.prepareWorkloads;
  assert.equal(Boolean(prepare), Boolean(proofs.length));
  if (!prepare) {
    assert.deepEqual(setup.inputSha256 ?? {}, pins);
    checkWorkloads(setup.workloads, phases);
    return setup;
  }
  const initial = { ...pins };
  for (const key of preparedInputKeys) delete initial[key];
  assert.deepEqual(setup.inputSha256, initial);
  checkWorkloads(setup.workloads, parserContract(contract.input).phases);
  return {
    ...setup,
    async prepareWorkloads() {
      let next = 0;
      await prepare(async (proof) => {
        assert.deepEqual(setup.inputSha256, pins);
        assert.ok(next < proofs.length);
        assert.deepEqual(proof, proofs[next]);
        await reportProof(proof);
        next++;
      });
      assert.equal(next, proofs.length);
      assert.deepEqual(setup.inputSha256, pins);
      checkWorkloads(setup.workloads, phases);
    },
  };
}

async function trial(payload) {
  const { emit, flush } = performanceWorkerReporter(payload);
  const { subject, row, qos } = payload;
  const binding = bindingFor(payload);
  let ready = false;
  let reason = "binding";
  try {
    assert.equal(process.platform, "win32");
    assert.ok(cacheDisabled());
    assert.deepEqual(process.execArgv, [
      ...subject.nodeArguments,
      comparisonNodeHeapFlag(binding.nodeHeapMiB),
    ]);
    assert.equal(process.version, binding.node);
    assert.equal(typeof globalThis.gc === "function", binding.gc);
    assert.equal(
      sha256(
        await readFile(new URL("../../package-lock.json", import.meta.url)),
      ),
      binding.packageLockSha256,
    );
    const { input, flags, workerSha256 } = row.definition;
    const contract = parserContract(input, flags);
    const pins = parserInputPins(input, flags);
    assert.deepEqual(row, parserProgramCase(row.definition, pins));
    assert.deepEqual(subject.workers, [
      { path: contract.workerPath, caseId: comparisonIdentity(row.definition) },
    ]);
    const worker = new URL("../../" + contract.workerPath, import.meta.url);
    assert.equal(sha256(await readFile(worker)), workerSha256);
    restrictWorkerEnvironment();
    disableCompileCache();
    assert.equal(await observeProcessQos(), qos);
    const denied = installOfflineClients();
    const { setupParserProgram } = await import(worker.href);
    const { runParserProgram, SAMPLE_INTERVAL_MS, WARMUP_COUNT, RUN_COUNT } =
      await import("../benchmarkSampling.mjs");
    assert.equal(row.definition.warmups, WARMUP_COUNT);
    assert.equal(row.definition.measuredRuns, RUN_COUNT);
    if (contract.intervalMs !== undefined)
      assert.equal(contract.intervalMs, SAMPLE_INTERVAL_MS);
    const { assertQuiescentMachine } =
      await import("../benchmarkEnvironment.mjs");
    await runParserProgram(
      () => {
        const setup = bindParserSetup(
          setupParserProgram({ argv: contract.flags }),
          contract,
          pins,
          (proof) => {
            assert.equal(denied.length, 0);
            return flush({ kind: "proof", proof });
          },
        );
        assert.equal(denied.length, 0);
        emit({ kind: "ready", binding });
        ready = true;
        return setup;
      },
      {
        async check() {
          try {
            await assertQuiescentMachine();
          } catch (error) {
            reason = error.message.startsWith("The machine is not idle:")
              ? "idle"
              : "binding";
            throw error;
          }
        },
        observe(observation) {
          assert.equal(denied.length, 0);
          return flush({ kind: "observation", observation });
        },
      },
    );
  } catch (error) {
    if (ready)
      reason =
        error.message === "Missing parser consumption evidence"
          ? "consumption"
          : "operation";
    return flush({
      kind: "sample",
      status: ready ? "failed" : "refused",
      reason,
    });
  }
  await flush({ kind: "sample", status: "completed" });
}

if (import.meta.main) {
  const payload = JSON.parse(await readFile(process.argv[2], "utf8"));
  assert.equal(comparisonIdentity(payload), process.argv[3]);
  await trial(payload);
}
