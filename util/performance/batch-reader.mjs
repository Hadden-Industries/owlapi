/** Replay one sealed suite against the caller's frozen selection and receipt.
 * No comparison basis, pair, semantic witness or cold memory receipt can
 * be inferred from this standalone observation or its first-use clock. */
import assert from "node:assert/strict";
import { basename, dirname } from "node:path";
import { BENCHMARK_DEFINITIONS } from "../benchmark-owlapi-java-parity.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { groupedMedian } from "../owlapi-reference/comparison-statistics.mjs";
import { reopenBatchJava } from "./batch-java.mjs";
import { readRun, readSelectedRuns } from "./records.mjs";

export async function readBatchSuite(path, link, expectedJava) {
  const record = await readRun(path);
  assert.equal(basename(path), link.run + ".jsonl", "Different batch filename");
  return replayBatch(dirname(path), record, link, expectedJava);
}

/** Reconcile all named receipts before consuming any samples or JVM pins. */
export async function readBatchSelection(
  directory,
  timed,
  cold,
  reference,
  expectedJava,
) {
  const links = [...timed, ...cold];
  const records = readSelectedRuns(
    directory,
    links.map(({ run }) => run),
  );
  const selected = [];
  for (const [i, record] of records.entries()) {
    const link = { ...links[i], ...reference };
    if (i < timed.length)
      selected.push({
        record,
        suite: await replayBatch(directory, record, link, expectedJava),
      });
    else {
      checkReceipt(record, link, "api-memory/1");
      await reopenBatchJava(directory, record, reference, link.javaSha256);
      selected[i - timed.length].memory = record;
    }
  }
  return selected;
}

function checkReceipt(record, { run, digest, sha256 }, protocol) {
  const { plan, end } = record;
  assert.equal(plan.schema, 3);
  assert.equal(plan.mode, "standalone");
  assert.equal(plan.protocol, protocol);
  assert.equal(record.run.run, run, "Different batch run");
  assert.equal(record.run.plan, digest, "Different batch selection");
  assert.equal(end.sha256, sha256, "Different batch evidence");
  assert.equal(end.state, "complete", "Interrupted API batch");
}

async function replayBatch(directory, record, link, expectedJava) {
  checkReceipt(record, link, "api-batch/1");
  const { jdk, javaVmName, javaSha256 } = link;
  const { plan, cases, workers } = record;
  assert.equal(workers.length, 1);
  const [worker] = workers;
  assert.equal(worker.status, "completed", "Unsuccessful API batch");

  // Resolve labels only for the exact canonical roster.
  const { workloadIds, runCount, behaviorProfileId, node } =
    cases[0].definition;
  const groups = BENCHMARK_DEFINITIONS.filter(({ id }) =>
    workloadIds.includes(id),
  );
  assert.deepEqual(
    groups.map(({ id }) => id),
    workloadIds,
    "Unknown or unordered API workloads",
  );
  const java = plan.engine === "java";
  const [subject] = plan.packages;
  if (expectedJava) {
    assert.ok(java, "Expected a released Java batch");
    assert.deepEqual(
      plan.comparisonMemory,
      expectedJava.comparisonMemory,
      "Different Java baseline limits",
    );
    assert.deepEqual(subject, expectedJava.subject, "Different Java release");
    const settings = { ...cases[0].definition };
    delete settings.workloadIds;
    assert.deepEqual(settings, expectedJava.settings, "Different Java inputs");
  }
  if (java) {
    // The seal pins the JDK digest, not a VM name or a local executable.
    assert.ok(jdk?.version, "Missing admitted JDK");
    assert.equal(comparisonIdentity(jdk), subject.jdkSha256, "Different JDK");
  }
  await reopenBatchJava(directory, record, { jdk, javaVmName }, javaSha256);
  const results = worker.phases.map(
    ({ id, verificationCount, firstUseWallMs, measurements }, index) => ({
      id,
      category: groups[index].category,
      verificationCount,
      firstUseWallMs,
      measurements,
      median: groupedMedian(java ? "java" : "js", measurements, runCount),
    }),
  );
  return java
    ? { javaVersion: jdk.version, owlapiVersion: subject.version, results }
    : { behaviorProfileId, nodeVersion: node, results };
}
