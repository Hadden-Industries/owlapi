/** Controller-side adapter. The caller retains the host grant and publishes
 * only after drain and verification of the entire prepared participant set. */
import assert from "node:assert/strict";
import { jsonEquals } from "../../scripts/canonical-json.mjs";
import {
  benchmarkBinding,
  benchmarkComparisonCases,
  benchmarkFixtureDigest,
  memoryProtocol,
  prepareBenchmarkMemory,
  runBenchmarkApiSemanticsComparison,
} from "../owlapi-reference/comparison-benchmarks.mjs";
import {
  batchHandoff,
  reopenBatchJava,
  retainBatchJava,
} from "./batch-java.mjs";
import { batchBinding } from "./batch-progress.mjs";
import {
  batchMemoryDispatch,
  createRun,
  planDigest,
  readRun,
  verifyBatchMemoryLinks,
} from "./records.mjs";

function refused(error) {
  if (typeof error.workerStarted !== "boolean") throw error;
  const { checkpoints, code } = error;
  return {
    failure: error,
    sample: {
      status: "refused",
      reason: !error.workerStarted
        ? "launch"
        : code === "ABORT_ERR"
          ? "timeout"
          : code === "ERR_WORKING_SET_OBSERVATION"
            ? "sampler"
            : "exit",
      ...(checkpoints?.length && { checkpoints }),
    },
  };
}

// Each participant supplies a frozen memory header and its sealed timed path.
// recheck re-admits the selected installation, reference and harness against
// the controller's original request, without reinstalling either engine.
export async function runBatchMemory(
  { directory, participants, environment, selected, fixtures, reference },
  { host, recheck, appendObservedWorker, observeWindow },
) {
  const entries = structuredClone(participants);
  const [{ header: first }] = entries;
  const [{ definition, memory }] = first.cases;
  const { profiles, protocol } = memory;
  const {
    workloadIds,
    syntaxCount,
    importClosureCount,
    warmupCount,
    runCount,
  } = definition;
  const parameters = { syntaxCount, importClosureCount, warmupCount, runCount };
  const selection = {
    input: workloadIds,
    ...(profiles.length === 1 && { profile: profiles[0] }),
  };
  const definitions = benchmarkComparisonCases(selection, parameters).map(
    ({ caseId, definition }) => ({ caseId, ...definition }),
  );
  const actual = { ...host.environment };
  delete actual.clock;
  delete actual.sampler;
  const roles = new Map();
  const ids = new Set();
  for (const entry of entries) {
    const { plan, cases, run } = entry.header;
    planDigest(plan, cases);
    assert.ok(jsonEquals(run.environment, actual));
    assert.ok(
      jsonEquals(plan, {
        ...first.plan,
        engine: plan.engine,
        packages: plan.packages,
      }),
    );
    const [row] = cases;
    assert.ok(
      jsonEquals(row.memory, {
        ...memory,
        batchSha256: row.memory.batchSha256,
      }),
    );
    const role = row.definition.behaviorProfileId ?? "java";
    assert.ok(!roles.has(role) && !ids.has(run.run), "Duplicate participant");
    roles.set(role, entry);
    ids.add(run.run);
    entry.turns = batchMemoryDispatch(entry.header);
    entry.pins = [];
  }
  assert.deepEqual(new Set(roles.keys()), new Set(["java", ...profiles]));

  async function verifySources() {
    await recheck();
    const witness = await runBenchmarkApiSemanticsComparison(
      { ...selection, action: "verify" },
      {
        ...environment,
        benchmarkFixtures: fixtures,
        benchmarkParameters: parameters,
        benchmarkSubject: async () => selected,
      },
    );
    const binding = benchmarkBinding(
      environment,
      selected,
      await benchmarkFixtureDigest(fixtures),
      {
        kind: "fresh-observation",
        oracle: reference.oracle,
        jdk: reference.jdk,
      },
      definitions,
    );
    assert.ok(
      jsonEquals(
        protocol,
        memoryProtocol(protocol.coldSamples, binding, protocol.attemptId),
      ),
    );
    assert.ok(protocol.supported, "Unsupported API memory host");
    const used = new Set(ids);
    for (const { header, batchPath, javaSha256 } of entries) {
      const batch = await readRun(batchPath);
      assert.ok(!used.has(batch.run.run), "Reused timed run identity");
      used.add(batch.run.run);
      verifyBatchMemoryLinks(header, batch, witness, binding);
      await reopenBatchJava(directory, batch, reference, javaSha256);
    }
    return witness;
  }

  const witness = await verifySources();
  for (const entry of entries)
    entry.writer = await createRun(directory, entry.header);
  // Only this generator advances the global order. Per-file cursors verify
  // projections of that order and never start processes of their own.
  for await (const trial of prepareBenchmarkMemory({
    javaObservation: !!first.plan.comparisonMemory,
    environment,
    selected,
    fixtures,
    reference,
    definitions,
    witness,
    protocol,
  })) {
    const { writer, turns, header, pins } = roles.get(trial.engine);
    const { identity, ...turn } = turns.next().value;
    assert.deepEqual(identity, trial.identity);
    assert.equal(turn.input, trial.input);
    assert.equal(turn.slot, trial.slot);
    assert.equal(turn.round, trial.index + 1);
    writer.beforeLaunch(turn.case, turn.round, turn.n);
    await recheck();
    await trial.check();
    const { sample, failure, start, finish, ms } = await observeWindow(
      trial.launch,
      refused,
    );
    const row = { t: "worker", ...turn };
    // This interval is controller activity only. The cold process supplies
    // raw OS and heap bytes, never a per-operation timing.
    if (!failure || failure.workerStarted)
      Object.assign(row, { start, ms, idleRetries: 0 });
    if (failure) Object.assign(row, sample);
    else {
      const { run, cases, plan } = header;
      row.status = "completed";
      row.binding = batchBinding({
        executionId: run.run,
        subject: plan.packages[0],
        row: cases[0],
        nodeHeapMiB: run.environment.heapMiB,
      });
      row.sample = sample;
      if (plan.engine === "java" && plan.comparisonMemory) {
        await trial.check();
        row.jvm = await trial.takeJava(async (path, pin) => {
          pins.push(
            await retainBatchJava(directory, run.run, turn.n, path, pin),
          );
        });
      }
    }
    await appendObservedWorker(writer, host, row, finish);
    if (failure) throw failure;
    await trial.check();
    await recheck();
  }
  for (const { turns } of entries)
    assert.ok(turns.next().done, "Incomplete API memory rotation");
  await verifySources();
  return entries.map(({ writer, pins }) =>
    batchHandoff(writer.prepare(), pins),
  );
}
