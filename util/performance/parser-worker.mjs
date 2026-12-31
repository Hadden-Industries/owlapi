/** Isolated checkout parser trial. No load or working-set checkpoints. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getCompileCacheDir } from "node:module";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { comparisonNodeHeapFlag } from "../owlapi-reference/comparison-job.mjs";
import { performanceWorkerReporter } from "../owlapi-reference/comparison-performance.mjs";
import { installOfflineFetch } from "../owlapi-reference/comparison-load.mjs";
import { blockNetworkClients } from "./network-clients.mjs";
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

// The parent retains only a verified prefix. No arbitrary worker output,
// paths or exception text enter an accepted record.
export function parserProgress(payload) {
  const { definition } = payload.row;
  const ids = ["first-use", ...definition.resultIds];
  const phases = [];
  let binding;
  let index = 0;
  let complete = false;
  function next() {
    phases.push({
      id: ids[index],
      unit: index === 1 ? "quads" : "axioms",
      samples: [],
    });
  }
  function failed(reason) {
    if (!binding) return { status: "refused", reason };
    return { status: "failed", binding, phases, reason };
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
        next();
        return;
      }
      if (message.kind === "sample") {
        if (message.status === "failed") {
          assert.ok(["operation", "consumption"].includes(message.reason));
          return failed(message.reason);
        }
        assert.equal(message.status, "completed");
        assert.ok(complete, "Incomplete parser program");
        return { status: "completed", binding, phases };
      }
      assert.equal(message.kind, "observation");
      assert.ok(!complete);
      const { id, unit, samples } = phases.at(-1);
      const offset = samples.length - definition.warmups;
      const { observation } = message;
      assert.equal(observation.id, index ? id : "generated-rdfxml-first-use");
      assert.equal(observation.consumed.unit, unit);
      assert.equal(
        observation.phase,
        !index ? "first-use" : offset < 0 ? "warmup" : "measured",
      );
      assert.equal(
        observation.index,
        index && offset >= 0 ? offset : samples.length,
      );
      assert.equal(
        observation.consumed.count,
        payload.row.inputs[index ? 1 : 0].count,
      );
      samples.push({
        ...observation.measurement,
        consumed: observation.consumed.count,
      });
      if (!index || offset + 1 === definition.measuredRuns) {
        index++;
        complete = index === ids.length;
        if (!complete) next();
      }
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
    assert.equal(process.env.NODE_OPTIONS, undefined);
    assert.equal(getCompileCacheDir(), undefined);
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
    assert.equal(row.definition.input, "rdfxml");
    assert.equal(
      sha256(
        await readFile(
          new URL("../benchmark-owlapi-rdfxml.mjs", import.meta.url),
        ),
      ),
      row.definition.workerSha256,
    );
    restrictWorkerEnvironment();
    assert.equal(await observeProcessQos(), qos);
    const denied = installOfflineFetch(() => "fetch");
    blockNetworkClients(() => {
      denied.push("network");
      throw Error("Parser workers run offline");
    });
    const { setupRdfXml } = await import("../benchmark-owlapi-rdfxml.mjs");
    const { runParserProgram } = await import("../benchmarkSampling.mjs");
    const { assertQuiescentMachine } =
      await import("../benchmarkEnvironment.mjs");
    await runParserProgram(
      () => {
        const setup = setupRdfXml();
        const [first, large] = row.inputs;
        assert.equal(setup.firstUse.inputBytes, first.bytes);
        assert.equal(setup.fixture.bytes, large.bytes);
        assert.equal(setup.fixture.count, large.count);
        assert.equal(setup.fixture.generator, row.generator);
        assert.equal(setup.sampling, "heap-wall-last");
        assert.deepEqual(setup.inputSha256, {
          firstUse: first.sha256,
          fixture: large.sha256,
        });
        assert.deepEqual(
          setup.workloads.map(({ id }) => id),
          row.definition.resultIds,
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
