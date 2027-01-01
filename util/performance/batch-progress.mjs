/** Accept only an ordered prefix of native whole-batch observations. */
import assert from "node:assert/strict";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";

export function batchBinding({ executionId, subject, row, nodeHeapMiB }) {
  const { node, gc, engine } = row.definition;
  const { orderedIdentity, maxHeapMiB, jdkSha256, installed } = subject;
  return {
    run: executionId,
    program: comparisonIdentity(row),
    subject: comparisonIdentity(subject),
    ...(engine === "java"
      ? { orderedIdentity, maxHeapMiB, jdkSha256 }
      : { installed, node, gc, nodeHeapMiB }),
  };
}

export function batchProgress(payload, javaVersion, observeHeap = false) {
  const { workloadIds, runCount, warmupCount, behaviorProfileId, engine } =
    payload.row.definition;
  const java = engine === "java";
  const expected = batchBinding(payload);
  const phases = [];
  let readyHeapMiB;
  let binding;
  let index = 0;
  let done = false;
  function failed(reason) {
    if (!binding) return { status: "refused", reason };
    return { status: "failed", reason, binding, phases };
  }
  return {
    failed,
    checkHeap(bytes) {
      assert.ok(observeHeap && java && done);
      assert.equal(readyHeapMiB, Math.floor(bytes / 1024 ** 2));
    },
    accept(message) {
      assert.ok(!done, "Unexpected batch progress after reply");
      if (!binding) {
        if (!java && message.kind === "sample") {
          assert.equal(message.status, "refused");
          assert.equal(message.reason, "binding");
          done = true;
          return failed("binding");
        }
        assert.equal(message.kind, "ready");
        if (java) {
          assert.ok(javaVersion);
          assert.equal(message.javaVersion, javaVersion);
          assert.equal(message.owlapiVersion, payload.subject.version);
          if (observeHeap) {
            assert.ok(
              Number.isSafeInteger(message.maxHeapMiB) &&
                message.maxHeapMiB > 0,
            );
            readyHeapMiB = message.maxHeapMiB;
          } else assert.equal(message.maxHeapMiB, expected.maxHeapMiB);
        } else assert.deepEqual(message.binding, expected);
        binding = expected;
        return;
      }
      if (message.kind === "sample") {
        done = true;
        if (message.status === "failed") {
          assert.ok(index < workloadIds.length, "Operation already complete");
          assert.equal(message.reason, "operation");
          return failed("operation");
        }
        assert.equal(message.status, "completed");
        assert.equal(index, workloadIds.length, "Incomplete batch suite");
        return { status: "completed", binding, phases };
      }
      assert.equal(message.kind, "observation");
      const { observation } = message;
      assert.ok(index < workloadIds.length);
      const id = workloadIds[index];
      assert.equal(observation.id, id, "Out-of-order batch workload");
      assert.equal(observation.behaviorProfileId, behaviorProfileId);
      const { consumed, measurement } = observation;
      assert.equal(consumed.unit, "verification-count");
      assert.ok(Number.isSafeInteger(consumed.count) && consumed.count >= 0);
      if (index === phases.length) {
        assert.equal(observation.phase, "first-use");
        assert.equal(observation.index, 0);
        assert.ok(
          Number.isFinite(measurement.wallMs) && measurement.wallMs >= 0,
        );
        phases.push({
          id,
          verificationCount: consumed.count,
          firstUseWallMs: measurement.wallMs,
          warmupCount: 0,
          measurements: [],
        });
        return;
      }
      const phase = phases[index];
      if (phase.warmupCount < warmupCount) {
        assert.equal(observation.phase, "warmup");
        assert.equal(observation.index, phase.warmupCount);
        assert.equal(measurement, null);
        phase.warmupCount++;
        return;
      }
      assert.equal(observation.phase, "measured");
      assert.equal(observation.index, phase.measurements.length);
      assert.equal(consumed.count, phase.verificationCount);
      const heap = java ? "retainedHeapDeltaBytes" : "sampledHeapDeltaBytes";
      assert.deepEqual(Object.keys(measurement).sort(), [heap, "wallMs"]);
      assert.ok(Number.isFinite(measurement.wallMs) && measurement.wallMs >= 0);
      assert.ok(Number.isSafeInteger(measurement[heap]));
      assert.ok(!java || measurement[heap] >= 0);
      phase.measurements.push(measurement);
      if (phase.measurements.length === runCount) index++;
    },
  };
}
